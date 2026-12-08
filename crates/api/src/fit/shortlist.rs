//! The daily shortlist (fit engine, fit-picks-quality). Pure logic: no clock, no
//! database, no timezone database. The caller passes `now` and a zone that
//! implements `chrono::TimeZone`, so the DST rules come from that zone.
//!
//! A shortlist day runs from `build_at` (local time) on one date to `build_at`
//! on the next. Its bounds are resolved as instants in the zone, never by adding
//! 24 hours, so a day is 23 or 25 hours long on a DST change. A `build_at` that
//! falls in a skipped hour moves forward to the first real instant after it. In
//! a repeated hour it takes the earlier instant.

use chrono::{DateTime, Duration, LocalResult, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};

/// How far a skipped local time is moved forward, one minute at a time, before
/// giving up. Real zones skip one or two hours at most.
const GAP_SEARCH_MINUTES: i64 = 3 * 60;

/// A candidate pick: a job's current scored result.
#[derive(Debug, Clone, PartialEq)]
pub struct Candidate {
    pub job_id: String,
    pub fit_id: String,
    /// The stored score, 0 to 100.
    pub score: u32,
}

/// Parses `HH:MM` (24-hour, two digits each). `None` for anything else.
pub fn parse_build_at(text: &str) -> Option<NaiveTime> {
    let strict = text.len() == 5 && text.as_bytes().get(2) == Some(&b':');
    if strict {
        NaiveTime::parse_from_str(text, "%H:%M").ok()
    } else {
        None
    }
}

/// The instant of a local date and time in `tz`. A skipped time moves forward to
/// the first valid minute after the gap. A repeated time takes the earlier instant.
fn local_instant<Tz: TimeZone>(tz: &Tz, local: NaiveDateTime) -> DateTime<Utc> {
    let mut probe = local;
    for _ in 0..=GAP_SEARCH_MINUTES {
        match tz.from_local_datetime(&probe) {
            LocalResult::Single(instant) => return instant.with_timezone(&Utc),
            LocalResult::Ambiguous(earlier, _) => return earlier.with_timezone(&Utc),
            LocalResult::None => probe += Duration::minutes(1),
        }
    }
    // Unreachable for a real zone. Reading the local time as UTC keeps the
    // bounds ordered rather than panicking.
    Utc.from_utc_datetime(&local)
}

/// The start of shortlist day `day` (the `build_at` on that date), as an instant.
pub fn day_start<Tz: TimeZone>(tz: &Tz, day: NaiveDate, build_at: NaiveTime) -> DateTime<Utc> {
    local_instant(tz, day.and_time(build_at))
}

/// The half-open window `[start, end)` of shortlist day `day`. `end` is the
/// next day's start. The window is 23 or 25 hours long on a DST change.
pub fn day_bounds<Tz: TimeZone>(
    tz: &Tz,
    day: NaiveDate,
    build_at: NaiveTime,
) -> (DateTime<Utc>, DateTime<Utc>) {
    let next = day.succ_opt().unwrap_or(day);
    (day_start(tz, day, build_at), day_start(tz, next, build_at))
}

/// The shortlist day an instant belongs to.
pub fn day_of<Tz: TimeZone>(tz: &Tz, now: DateTime<Utc>, build_at: NaiveTime) -> NaiveDate {
    let local_day = now.with_timezone(tz).date_naive();
    if now < day_start(tz, local_day, build_at) {
        local_day.pred_opt().unwrap_or(local_day)
    } else {
        local_day
    }
}

/// The day key stored in `daily_picks.day`.
pub fn day_key(day: NaiveDate) -> String {
    day.format("%Y-%m-%d").to_string()
}

/// Chooses the picks for one day. `taken` is how many picks the day already
/// has, and they count against `cap`. Only scores at or above `min_score` are
/// eligible. Higher scores come first, and ties go by job id, so the same input
/// always gives the same picks.
pub fn select(candidates: &[Candidate], taken: usize, cap: u32, min_score: u32) -> Vec<Candidate> {
    let room = usize::try_from(cap)
        .unwrap_or(usize::MAX)
        .saturating_sub(taken);
    let mut eligible: Vec<&Candidate> = candidates
        .iter()
        .filter(|candidate| candidate.score >= min_score)
        .collect();
    eligible.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.job_id.cmp(&b.job_id)));
    eligible.into_iter().take(room).cloned().collect()
}

#[cfg(test)]
mod tests {
    use chrono::FixedOffset;

    use super::*;

    fn at(hour: u32, minute: u32) -> NaiveTime {
        NaiveTime::from_hms_opt(hour, minute, 0).expect("a time")
    }

    fn date(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).expect("a date")
    }

    /// A zone with a US-style DST rule for 2026: EST (UTC-5) and EDT (UTC-4).
    /// The clock jumps 02:00 to 03:00 on 2026-03-08 and back 02:00 to 01:00 on
    /// 2026-11-01. Local times in the gap have no instant, and local times in the
    /// repeat have two.
    #[derive(Debug, Clone, Copy)]
    struct DstZone;

    const EST: i32 = -5 * 3600;
    const EDT: i32 = -4 * 3600;

    fn est() -> FixedOffset {
        FixedOffset::east_opt(EST).expect("an offset")
    }

    fn edt() -> FixedOffset {
        FixedOffset::east_opt(EDT).expect("an offset")
    }

    fn spring_gap_start() -> NaiveDateTime {
        date(2026, 3, 8).and_time(at(2, 0))
    }

    fn spring_gap_end() -> NaiveDateTime {
        date(2026, 3, 8).and_time(at(3, 0))
    }

    fn fall_repeat_start() -> NaiveDateTime {
        date(2026, 11, 1).and_time(at(1, 0))
    }

    fn fall_repeat_end() -> NaiveDateTime {
        date(2026, 11, 1).and_time(at(2, 0))
    }

    impl TimeZone for DstZone {
        type Offset = FixedOffset;

        fn from_offset(_: &FixedOffset) -> Self {
            DstZone
        }

        fn offset_from_local_date(&self, local: &NaiveDate) -> LocalResult<FixedOffset> {
            self.offset_from_local_datetime(&local.and_time(at(12, 0)))
        }

        fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> LocalResult<FixedOffset> {
            if *local >= spring_gap_start() && *local < spring_gap_end() {
                LocalResult::None
            } else if *local >= fall_repeat_start() && *local < fall_repeat_end() {
                LocalResult::Ambiguous(edt(), est())
            } else if *local >= spring_gap_end() && *local < fall_repeat_start() {
                LocalResult::Single(edt())
            } else {
                LocalResult::Single(est())
            }
        }

        fn offset_from_utc_date(&self, utc: &NaiveDate) -> FixedOffset {
            self.offset_from_utc_datetime(&utc.and_time(at(12, 0)))
        }

        fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> FixedOffset {
            // EDT starts at 07:00 UTC on 2026-03-08 and ends at 06:00 UTC on 2026-11-01.
            let spring = date(2026, 3, 8).and_time(at(7, 0));
            let fall = date(2026, 11, 1).and_time(at(6, 0));
            if *utc >= spring && *utc < fall {
                edt()
            } else {
                est()
            }
        }
    }

    fn utc(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(y, mo, d, h, mi, 0)
            .single()
            .expect("a utc instant")
    }

    #[test]
    fn a_fixed_offset_day_is_24_hours() {
        let zone = FixedOffset::east_opt(0).expect("an offset");
        let (start, end) = day_bounds(&zone, date(2026, 12, 7), at(6, 0));
        assert_eq!(start, utc(2026, 12, 7, 6, 0));
        assert_eq!(end - start, Duration::hours(24));
    }

    #[test]
    fn the_spring_day_is_23_hours_and_the_fall_day_is_25() {
        let zone = DstZone;
        // The clock jumps on 2026-03-08 at 02:00 EST (07:00 UTC). A day from 03:00
        // on the 7th to 03:00 on the 8th spans it: 08:00 UTC to 07:00 UTC.
        let (start, end) = day_bounds(&zone, date(2026, 3, 7), at(3, 0));
        assert_eq!(start, utc(2026, 3, 7, 8, 0));
        assert_eq!(end, utc(2026, 3, 8, 7, 0));
        assert_eq!(end - start, Duration::hours(23));

        // The clock falls back on 2026-11-01 at 02:00 EDT (06:00 UTC). A day from
        // 03:00 on the 31st to 03:00 on the 1st spans it: 07:00 UTC to 08:00 UTC.
        let (start, end) = day_bounds(&zone, date(2026, 10, 31), at(3, 0));
        assert_eq!(start, utc(2026, 10, 31, 7, 0));
        assert_eq!(end, utc(2026, 11, 1, 8, 0));
        assert_eq!(end - start, Duration::hours(25));

        // A day that doesn't cross a change is 24 hours.
        let (start, end) = day_bounds(&zone, date(2026, 3, 8), at(3, 0));
        assert_eq!(end - start, Duration::hours(24));
    }

    #[test]
    fn the_fall_day_has_an_extra_hour_of_instants_that_map_to_one_day() {
        let zone = DstZone;
        let build = at(3, 0);
        // The 31st's day starts at 07:00 UTC and the 1st's at 08:00 UTC.
        assert_eq!(
            day_of(&zone, utc(2026, 10, 31, 6, 59), build),
            date(2026, 10, 30)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 10, 31, 7, 0), build),
            date(2026, 10, 31)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 11, 1, 7, 59), build),
            date(2026, 10, 31)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 11, 1, 8, 0), build),
            date(2026, 11, 1)
        );
    }

    #[test]
    fn a_build_time_in_the_skipped_hour_moves_forward_and_in_the_repeat_takes_the_earlier() {
        let zone = DstZone;
        // 02:30 does not exist on 2026-03-08. It resolves to 03:00 EDT, which is 07:00 UTC.
        assert_eq!(
            day_start(&zone, date(2026, 3, 8), at(2, 30)),
            utc(2026, 3, 8, 7, 0)
        );
        // 01:30 happens twice on 2026-11-01. The first one is EDT, which is 05:30 UTC.
        assert_eq!(
            day_start(&zone, date(2026, 11, 1), at(1, 30)),
            utc(2026, 11, 1, 5, 30)
        );
    }

    #[test]
    fn the_day_an_instant_belongs_to_follows_the_build_time_across_dst() {
        let zone = DstZone;
        let build = at(6, 0);
        // The 8th's window starts at 10:00 UTC. 09:59 UTC is still the 7th.
        assert_eq!(
            day_of(&zone, utc(2026, 3, 8, 9, 59), build),
            date(2026, 3, 7)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 3, 8, 10, 0), build),
            date(2026, 3, 8)
        );
        // Just before and after the 9th's build time, which is 10:00 UTC on the 9th.
        assert_eq!(
            day_of(&zone, utc(2026, 3, 9, 9, 59), build),
            date(2026, 3, 8)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 3, 9, 10, 0), build),
            date(2026, 3, 9)
        );
        // Every instant in the 25-hour fall day maps to that day, or to the one before.
        assert_eq!(
            day_of(&zone, utc(2026, 11, 1, 10, 59), build),
            date(2026, 10, 31)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 11, 1, 11, 0), build),
            date(2026, 11, 1)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 11, 2, 10, 59), build),
            date(2026, 11, 1)
        );
        assert_eq!(
            day_of(&zone, utc(2026, 11, 2, 11, 0), build),
            date(2026, 11, 2)
        );
    }

    #[test]
    fn consecutive_days_tile_the_timeline_with_no_gap_or_overlap() {
        let zone = DstZone;
        let build = at(6, 0);
        let mut day = date(2026, 3, 6);
        for _ in 0..7 {
            let (_, end) = day_bounds(&zone, day, build);
            let (next_start, _) = day_bounds(&zone, day.succ_opt().expect("a day"), build);
            assert_eq!(end, next_start, "{day}");
            day = day.succ_opt().expect("a day");
        }
    }

    #[test]
    fn a_build_time_reads_only_as_hh_mm() {
        assert_eq!(parse_build_at("06:00"), Some(at(6, 0)));
        assert_eq!(parse_build_at("23:59"), Some(at(23, 59)));
        assert_eq!(parse_build_at("6:00"), None);
        assert_eq!(parse_build_at("25:00"), None);
        assert_eq!(parse_build_at("06:00:00"), None);
        assert_eq!(day_key(date(2026, 3, 8)), "2026-03-08");
    }

    fn candidate(job: &str, score: u32) -> Candidate {
        Candidate {
            job_id: job.into(),
            fit_id: format!("fit-{job}"),
            score,
        }
    }

    #[test]
    fn the_cap_takes_the_best_scores_and_counts_the_picks_already_made() {
        let pool = [
            candidate("c", 70),
            candidate("a", 90),
            candidate("d", 61),
            candidate("b", 90),
        ];
        let picked: Vec<String> = select(&pool, 0, 3, 60)
            .into_iter()
            .map(|c| c.job_id)
            .collect();
        // Score first, then job id, so the two 90s come as a, b.
        assert_eq!(picked, ["a", "b", "c"]);
        // One pick already made today leaves two places.
        assert_eq!(select(&pool, 1, 3, 60).len(), 2);
        assert!(select(&pool, 3, 3, 60).is_empty());
        // A day past its cap gets nothing, and the subtraction does not wrap.
        assert!(select(&pool, 9, 3, 60).is_empty());
    }

    #[test]
    fn scores_below_the_minimum_are_never_picked() {
        let pool = [candidate("low", 59), candidate("edge", 60)];
        let picked: Vec<String> = select(&pool, 0, 10, 60)
            .into_iter()
            .map(|c| c.job_id)
            .collect();
        assert_eq!(picked, ["edge"]);
        assert!(select(&pool, 0, 0, 60).is_empty());
    }
}
