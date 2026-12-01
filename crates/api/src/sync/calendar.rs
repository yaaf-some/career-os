//! Calendar sync helpers (JOB-6 follow-up): UTC-normalized times and pruning of
//! events that were deleted or cancelled in Google Calendar.

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use sqlx::SqlitePool;

use crate::{
    db::{new_id, now_iso},
    error::AppError,
    state::AppState,
};

const CALENDAR_PAGE: usize = 20;

/// Pulls upcoming Google Calendar events into `calendar_events` and prunes
/// events deleted/cancelled in Google inside the returned window.
pub async fn sync_events(state: &AppState, access_token: &str) -> Result<i64, AppError> {
    let now = now_iso();
    let time_min = now_iso();
    let events = state
        .calendar
        .list_upcoming_events(access_token, &time_min, CALENDAR_PAGE as u32)
        .await?;

    let mut cal_count = 0_i64;
    let mut last_start: Option<String> = None;
    for evt in &events {
        let starts_at = normalize_event_time(
            &evt.start
                .date_time
                .clone()
                .or_else(|| evt.start.date.clone())
                .unwrap_or_else(|| now.clone()),
        );
        let ends_at = normalize_event_time(
            &evt.end
                .date_time
                .clone()
                .or_else(|| evt.end.date.clone())
                .unwrap_or_else(|| starts_at.clone()),
        );
        last_start = Some(starts_at.clone());
        let title = evt
            .summary
            .clone()
            .unwrap_or_else(|| "Calendar Event".to_string());
        let kind = if title.to_ascii_lowercase().contains("prep") {
            "prep"
        } else if title.to_ascii_lowercase().contains("follow") {
            "followup"
        } else {
            "interview"
        };

        sqlx::query(
            r#"
            INSERT INTO calendar_events (
                id, gcal_event_id, kind, title, starts_at, ends_at, html_link, created_at
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(gcal_event_id) DO UPDATE SET
                title = excluded.title,
                starts_at = excluded.starts_at,
                ends_at = excluded.ends_at,
                html_link = excluded.html_link
            "#,
        )
        .bind(new_id())
        .bind(&evt.id)
        .bind(kind)
        .bind(title)
        .bind(starts_at)
        .bind(ends_at)
        .bind(&evt.html_link)
        .bind(&now)
        .execute(&state.pool)
        .await?;
        cal_count += 1;
    }

    // Events deleted/cancelled in Google drop out of the list; remove them
    // from the window Google actually returned (all upcoming if the page
    // wasn't full, otherwise up to the last returned start).
    let kept: Vec<String> = events.iter().map(|e| e.id.clone()).collect();
    let window_end = (events.len() >= CALENDAR_PAGE)
        .then_some(last_start)
        .flatten();
    prune_missing_events(&state.pool, &kept, &time_min, window_end.as_deref()).await?;

    Ok(cal_count)
}

/// Google returns `dateTime` with the calendar's offset (`…T19:00:00+02:00`) or
/// an all-day `date` (`2026-11-29`). Stored times are UTC `…Z` so they compare
/// correctly as text. Unparseable input is returned unchanged.
pub fn normalize_event_time(raw: &str) -> String {
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return dt
            .with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Secs, true);
    }
    if let Ok(d) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return d
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_utc()
            .to_rfc3339_opts(SecondsFormat::Secs, true);
    }
    raw.to_string()
}

/// Removes synced events that Google no longer returns inside the window it
/// actually listed: events ending at/after `window_start`, and — when the list
/// was truncated at the page limit — starting at/before `window_end` (the last
/// returned start). Events outside that window are left alone.
pub async fn prune_missing_events(
    pool: &SqlitePool,
    kept_gcal_ids: &[String],
    window_start: &str,
    window_end: Option<&str>,
) -> Result<u64, AppError> {
    let kept =
        serde_json::to_string(kept_gcal_ids).map_err(|e| AppError::Internal(anyhow::anyhow!(e)))?;
    let res = sqlx::query(
        r#"
        DELETE FROM calendar_events
        WHERE ends_at >= ?1
          AND (?2 IS NULL OR starts_at <= ?2)
          AND gcal_event_id NOT IN (SELECT value FROM json_each(?3))
        "#,
    )
    .bind(window_start)
    .bind(window_end)
    .bind(kept)
    .execute(pool)
    .await?;
    Ok(res.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_offsets_and_all_day_dates_to_utc() {
        assert_eq!(
            normalize_event_time("2026-11-29T19:00:00+02:00"),
            "2026-11-29T17:00:00Z"
        );
        assert_eq!(
            normalize_event_time("2026-11-29T17:00:00Z"),
            "2026-11-29T17:00:00Z"
        );
        assert_eq!(normalize_event_time("2026-11-29"), "2026-11-29T00:00:00Z");
        assert_eq!(normalize_event_time("garbage"), "garbage");
    }

    async fn seeded() -> SqlitePool {
        let pool = crate::db::init_pool("sqlite::memory:").await.unwrap();
        sqlx::query(
            "INSERT INTO calendar_events (id, gcal_event_id, kind, title, starts_at, ends_at) VALUES
             ('past','g-past','interview','Past','2026-11-01T10:00:00Z','2026-11-01T11:00:00Z'),
             ('kept','g-kept','interview','Kept','2026-11-29T10:00:00Z','2026-11-29T11:00:00Z'),
             ('gone','g-gone','prep','Deleted in Google','2026-11-29T17:00:00Z','2026-11-29T17:30:00Z'),
             ('far','g-far','interview','Beyond page','2027-03-01T10:00:00Z','2027-03-01T11:00:00Z')",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    async fn ids(pool: &SqlitePool) -> Vec<String> {
        sqlx::query_scalar("SELECT id FROM calendar_events ORDER BY id")
            .fetch_all(pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn prunes_only_missing_events_inside_the_listed_window() {
        // Truncated page ending 2026-12-31: the March event is outside the window.
        let pool = seeded().await;
        let n = prune_missing_events(
            &pool,
            &["g-kept".into()],
            "2026-11-28T00:00:00Z",
            Some("2026-12-31T00:00:00Z"),
        )
        .await
        .unwrap();
        assert_eq!(n, 1);
        assert_eq!(ids(&pool).await, ["far", "kept", "past"]);

        // Complete list (no page limit hit): everything upcoming not returned goes.
        let n = prune_missing_events(&pool, &["g-kept".into()], "2026-11-28T00:00:00Z", None)
            .await
            .unwrap();
        assert_eq!(n, 1);
        assert_eq!(ids(&pool).await, ["kept", "past"]);
    }
}
