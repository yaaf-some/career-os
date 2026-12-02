//! Pure RFC 5545 iCalendar rendering & parsing for CalDAV `VEVENT` and
//! `VTODO` items, plus the `VALARM` display alarms (`AlarmSpec`).

use std::str::FromStr;

use chrono::{DateTime, Duration, NaiveDateTime, SecondsFormat, Utc};
use icalendar::{
    Alarm, Calendar, CalendarComponent, CalendarDateTime, Component, DatePerhapsTime, Event,
    EventLike, EventStatus, Related, Todo, TodoStatus,
};

use crate::config::CaldavConfig;
use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventKind {
    Interview,
    Prep,
    Followup,
}

impl EventKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Interview => "interview",
            Self::Prep => "prep",
            Self::Followup => "followup",
        }
    }

    pub fn from_db(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "prep" => Self::Prep,
            "followup" => Self::Followup,
            _ => Self::Interview,
        }
    }

    pub fn from_str_or_title(raw: Option<&str>, summary: &str) -> Self {
        if let Some(kind) = raw {
            match kind.trim().to_ascii_lowercase().as_str() {
                "prep" => return Self::Prep,
                "followup" => return Self::Followup,
                "interview" => return Self::Interview,
                _ => {}
            }
        }
        let lower = summary.to_ascii_lowercase();
        if lower.contains("prep") {
            Self::Prep
        } else if lower.contains("follow") {
            Self::Followup
        } else {
            Self::Interview
        }
    }
}

/// RFC 5545 `VALARM` specification attached to `EventSpec` / `TodoSpec`.
/// Built by [`default_alarms`] from the `CALDAV_ALARM_*` settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlarmSpec {
    /// Offset in minutes relative to the event start / todo due time (e.g. `-15`).
    pub trigger_offset_minutes: i64,
    pub description: String,
}

/// Display alarms for an event kind, from the configured lead times.
///
/// `interview` and `prep` events alert that many minutes before the start
/// (`-PT..`), and an empty list turns them off. `followup` events and due
/// `VTODO`s alert at the moment they are due (`PT0S`).
pub fn default_alarms(kind: &str, config: &CaldavConfig) -> Vec<AlarmSpec> {
    let leads = |minutes: &[i64], what: &str| {
        minutes
            .iter()
            .map(|&m| AlarmSpec {
                trigger_offset_minutes: -m,
                description: format!("{what} in {m}m"),
            })
            .collect()
    };
    match kind {
        "interview" => leads(&config.alarm_interview_minutes, "Interview"),
        "prep" => leads(&config.alarm_prep_minutes, "Interview prep"),
        _ => vec![AlarmSpec {
            trigger_offset_minutes: 0,
            description: "Follow-up due".into(),
        }],
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventSpec {
    pub uid: String,
    pub kind: EventKind,
    pub job_id: Option<String>,
    pub title: String,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub location: Option<String>,
    pub notes: Option<String>,
    pub alarms: Vec<AlarmSpec>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TodoStatusSpec {
    NeedsAction,
    Completed,
    Cancelled,
}

impl TodoStatusSpec {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::NeedsAction => "needs_action",
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn from_db(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "completed" => Self::Completed,
            "cancelled" => Self::Cancelled,
            _ => Self::NeedsAction,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoSpec {
    pub uid: String,
    pub job_id: Option<String>,
    pub title: String,
    pub due_at: Option<DateTime<Utc>>,
    pub notes: Option<String>,
    pub status: TodoStatusSpec,
    pub completed_at: Option<DateTime<Utc>>,
    pub alarms: Vec<AlarmSpec>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedEvent {
    pub uid: String,
    pub kind: EventKind,
    pub title: String,
    pub starts_at: String,
    pub ends_at: String,
    pub location: Option<String>,
    pub notes: Option<String>,
    pub cancelled: bool,
    pub last_modified: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTodo {
    pub uid: String,
    pub title: String,
    pub notes: Option<String>,
    pub due_at: Option<String>,
    pub status: TodoStatusSpec,
    pub completed_at: Option<String>,
    pub last_modified: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedCalendar {
    pub events: Vec<ParsedEvent>,
    pub todos: Vec<ParsedTodo>,
}

pub fn render_event_ics(spec: &EventSpec) -> String {
    let now = Utc::now();
    let mut ev = Event::new();
    ev.uid(&spec.uid)
        .timestamp(now)
        .last_modified(now)
        .summary(&spec.title)
        .starts(spec.starts_at)
        .ends(spec.ends_at)
        .add_property("X-CAREEROS-KIND", spec.kind.as_str());

    if let Some(job_id) = spec.job_id.as_deref().filter(|s| !s.trim().is_empty()) {
        ev.add_property("X-CAREEROS-JOB-ID", job_id);
    }
    if let Some(location) = spec.location.as_deref().filter(|s| !s.trim().is_empty()) {
        ev.location(location.trim());
    }
    if let Some(notes) = spec.notes.as_deref().filter(|s| !s.trim().is_empty()) {
        ev.description(notes.trim());
    }
    for alarm in &spec.alarms {
        ev.alarm(Alarm::display(
            &alarm.description,
            Duration::minutes(alarm.trigger_offset_minutes),
        ));
    }

    Calendar::new().push(ev.done()).done().to_string()
}

pub fn render_todo_ics(spec: &TodoSpec) -> String {
    let now = Utc::now();
    let mut todo = Todo::new();
    todo.uid(&spec.uid)
        .timestamp(now)
        .last_modified(now)
        .summary(&spec.title)
        .add_property("X-CAREEROS-KIND", "followup");

    if let Some(job_id) = spec.job_id.as_deref().filter(|s| !s.trim().is_empty()) {
        todo.add_property("X-CAREEROS-JOB-ID", job_id);
    }
    if let Some(notes) = spec.notes.as_deref().filter(|s| !s.trim().is_empty()) {
        todo.description(notes.trim());
    }
    if let Some(due_at) = spec.due_at {
        todo.due(due_at);
    }
    match spec.status {
        TodoStatusSpec::NeedsAction => {
            todo.status(TodoStatus::NeedsAction);
        }
        TodoStatusSpec::Completed => {
            todo.status(TodoStatus::Completed)
                .percent_complete(100)
                .completed(spec.completed_at.unwrap_or(now));
        }
        TodoStatusSpec::Cancelled => {
            todo.status(TodoStatus::Cancelled);
        }
    }
    // A `VALARM` on a `VTODO` is relative to `DUE`; without one (or once the
    // item is done) there is nothing to alert on, and a start-relative trigger
    // with no `DTSTART` is invalid (RFC 5545 §3.6.6).
    if spec.due_at.is_some() && spec.status == TodoStatusSpec::NeedsAction {
        for alarm in &spec.alarms {
            let offset = Duration::minutes(alarm.trigger_offset_minutes);
            todo.alarm(Alarm::display(&alarm.description, (offset, Related::End)));
        }
    }

    Calendar::new().push(todo.done()).done().to_string()
}

pub fn parse_calendar_ics(raw: &str) -> Result<ParsedCalendar, AppError> {
    let normalized = raw.replace("\r\n", "\n");
    let cal = Calendar::from_str(&normalized)
        .map_err(|e| AppError::Upstream(format!("invalid iCalendar payload: {e}")))?;

    let mut parsed = ParsedCalendar::default();
    for component in &cal.components {
        match component {
            CalendarComponent::Event(ev) => {
                if let Some(item) = convert_event(ev) {
                    parsed.events.push(item);
                }
            }
            CalendarComponent::Todo(todo) => {
                if let Some(item) = convert_todo(todo) {
                    parsed.todos.push(item);
                }
            }
            _ => {}
        }
    }
    Ok(parsed)
}

fn convert_event(ev: &Event) -> Option<ParsedEvent> {
    let uid = ev.get_uid()?.trim().to_string();
    if uid.is_empty() {
        return None;
    }
    let (start_dt, all_day) = date_perhaps_time_to_utc(&ev.get_start()?)?;
    let end_dt = match ev.get_end() {
        Some(dt) => date_perhaps_time_to_utc(&dt)
            .map(|(end, _)| end)
            .unwrap_or_else(|| default_event_end(start_dt, all_day)),
        None => default_event_end(start_dt, all_day),
    };
    let title = ev
        .get_summary()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Calendar Event")
        .to_string();
    let kind = EventKind::from_str_or_title(ev.property_value("X-CAREEROS-KIND"), &title);
    let location = clean_opt(ev.get_location());
    let notes = clean_opt(ev.get_description());
    let cancelled = ev.get_status() == Some(EventStatus::Cancelled);
    let last_modified = ev
        .get_last_modified()
        .or_else(|| ev.get_timestamp())
        .map(fmt_utc);

    Some(ParsedEvent {
        uid,
        kind,
        title,
        starts_at: fmt_utc(start_dt),
        ends_at: fmt_utc(end_dt),
        location,
        notes,
        cancelled,
        last_modified,
    })
}

fn convert_todo(todo: &Todo) -> Option<ParsedTodo> {
    let uid = todo.get_uid()?.trim().to_string();
    if uid.is_empty() {
        return None;
    }
    let title = todo
        .get_summary()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Follow-up")
        .to_string();
    let notes = clean_opt(todo.get_description());
    let due_dt = todo
        .get_due()
        .or_else(|| todo.get_start())
        .and_then(|dt| date_perhaps_time_to_utc(&dt))
        .map(|(dt, _)| dt);
    let completed_dt = todo.get_completed();
    let status = match todo.get_status() {
        Some(TodoStatus::Completed) => TodoStatusSpec::Completed,
        Some(TodoStatus::Cancelled) => TodoStatusSpec::Cancelled,
        Some(_) => TodoStatusSpec::NeedsAction,
        None if completed_dt.is_some() || todo.get_percent_complete() == Some(100) => {
            TodoStatusSpec::Completed
        }
        None => TodoStatusSpec::NeedsAction,
    };
    let last_modified = todo
        .get_last_modified()
        .or_else(|| todo.get_timestamp())
        .map(fmt_utc);

    Some(ParsedTodo {
        uid,
        title,
        notes,
        due_at: due_dt.map(fmt_utc),
        status,
        completed_at: completed_dt.map(fmt_utc),
        last_modified,
    })
}

fn default_event_end(start: DateTime<Utc>, all_day: bool) -> DateTime<Utc> {
    if all_day {
        start + Duration::days(1)
    } else {
        start + Duration::minutes(30)
    }
}

fn date_perhaps_time_to_utc(dt: &DatePerhapsTime) -> Option<(DateTime<Utc>, bool)> {
    match dt {
        DatePerhapsTime::Date(d) => Some((d.and_hms_opt(0, 0, 0)?.and_utc(), true)),
        DatePerhapsTime::DateTime(cdt) => {
            let utc = match cdt {
                CalendarDateTime::Utc(u) => *u,
                CalendarDateTime::WithTimezone { date_time, tzid } => {
                    resolve_tzid(*date_time, tzid)
                }
                CalendarDateTime::Floating(naive) => naive.and_utc(),
            };
            Some((utc, false))
        }
    }
}

fn resolve_tzid(naive: NaiveDateTime, tzid: &str) -> DateTime<Utc> {
    let trimmed = tzid.trim();
    if let Some(utc) = (CalendarDateTime::WithTimezone {
        date_time: naive,
        tzid: trimmed.to_string(),
    })
    .try_into_utc()
    {
        return utc;
    }
    // Strip libical/Radicale prefix like `/freeassociation.sourceforge.net/America/New_York`.
    if let Some((_, tail)) = trimmed.trim_start_matches('/').split_once('/') {
        if let Some(utc) = (CalendarDateTime::WithTimezone {
            date_time: naive,
            tzid: tail.to_string(),
        })
        .try_into_utc()
        {
            return utc;
        }
    }
    naive.and_utc()
}

fn clean_opt(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub fn fmt_utc(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::Secs, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dt(rfc3339: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(rfc3339)
            .unwrap()
            .with_timezone(&Utc)
    }

    #[test]
    fn default_alarms_follow_the_configured_lead_times() {
        let cfg = CaldavConfig::default();
        let offsets = |kind: &str, cfg: &CaldavConfig| -> Vec<i64> {
            default_alarms(kind, cfg)
                .iter()
                .map(|a| a.trigger_offset_minutes)
                .collect()
        };
        assert_eq!(offsets("interview", &cfg), vec![-60, -15]);
        assert_eq!(offsets("prep", &cfg), vec![-15]);
        assert_eq!(offsets("followup", &cfg), vec![0]);

        let custom = CaldavConfig {
            alarm_interview_minutes: vec![30],
            alarm_prep_minutes: vec![],
            ..CaldavConfig::default()
        };
        assert_eq!(offsets("interview", &custom), vec![-30]);
        assert!(offsets("prep", &custom).is_empty());
    }

    #[test]
    fn generated_ics_carries_display_alarms_for_each_kind() {
        let cfg = CaldavConfig::default();
        let event = |kind: EventKind, name: &str| EventSpec {
            uid: format!("career-os-evt-{name}"),
            kind,
            job_id: None,
            title: name.into(),
            starts_at: dt("2026-12-10T15:00:00Z"),
            ends_at: dt("2026-12-10T15:45:00Z"),
            location: None,
            notes: None,
            alarms: default_alarms(kind.as_str(), &cfg),
        };
        let interview = render_event_ics(&event(EventKind::Interview, "interview"));
        assert_eq!(interview.matches("BEGIN:VALARM").count(), 2);
        assert!(interview.contains("TRIGGER:-PT3600S"));
        assert!(interview.contains("TRIGGER:-PT900S"));
        assert!(interview.contains("ACTION:DISPLAY"));
        assert!(interview.contains("DESCRIPTION:Interview in 60m"));

        let prep = render_event_ics(&event(EventKind::Prep, "prep"));
        assert_eq!(prep.matches("BEGIN:VALARM").count(), 1);
        assert!(prep.contains("TRIGGER:-PT900S"));

        let followup = render_event_ics(&event(EventKind::Followup, "followup"));
        assert_eq!(followup.matches("BEGIN:VALARM").count(), 1);
        assert!(followup.contains("TRIGGER:P0D"));

        let todo = render_todo_ics(&TodoSpec {
            uid: "career-os-todo-1".into(),
            job_id: None,
            title: "Follow up".into(),
            due_at: Some(dt("2026-12-10T15:00:00Z")),
            notes: None,
            status: TodoStatusSpec::NeedsAction,
            completed_at: None,
            alarms: default_alarms("followup", &cfg),
        });
        assert_eq!(todo.matches("BEGIN:VALARM").count(), 1);
        assert!(todo.contains("ACTION:DISPLAY"));
        assert!(todo.contains("TRIGGER;RELATED=END:P0D"));
        assert!(todo.contains("DESCRIPTION:Follow-up due"));

        for (due_at, status) in [
            (None, TodoStatusSpec::NeedsAction),
            (Some(dt("2026-12-10T15:00:00Z")), TodoStatusSpec::Completed),
            (Some(dt("2026-12-10T15:00:00Z")), TodoStatusSpec::Cancelled),
        ] {
            let ics = render_todo_ics(&TodoSpec {
                uid: "career-os-todo-2".into(),
                job_id: None,
                title: "Follow up".into(),
                due_at,
                notes: None,
                status,
                completed_at: None,
                alarms: default_alarms("followup", &cfg),
            });
            assert!(!ics.contains("BEGIN:VALARM"), "{due_at:?} {status:?}");
        }
    }

    #[test]
    fn event_round_trip_and_valarm_hook() {
        let spec = EventSpec {
            uid: "career-os-evt-1".into(),
            kind: EventKind::Interview,
            job_id: Some("job-1".into()),
            title: "Acme: System Design".into(),
            starts_at: dt("2026-12-10T15:00:00Z"),
            ends_at: dt("2026-12-10T15:45:00Z"),
            location: Some("Zoom".into()),
            notes: Some("Review distributed locks".into()),
            alarms: vec![AlarmSpec {
                trigger_offset_minutes: -15,
                description: "Interview in 15m".into(),
            }],
        };

        let ics = render_event_ics(&spec);
        assert!(ics.contains("BEGIN:VEVENT"));
        assert!(ics.contains("BEGIN:VALARM"));
        assert!(ics.contains("ACTION:DISPLAY"));
        assert!(ics.contains("TRIGGER:-PT900S"));
        assert!(ics.contains("DESCRIPTION:Interview in 15m"));
        assert!(ics.contains("X-CAREEROS-KIND:interview"));
        assert!(ics.contains("X-CAREEROS-JOB-ID:job-1"));

        let parsed = parse_calendar_ics(&ics).unwrap();
        assert_eq!(parsed.events.len(), 1);
        let e = &parsed.events[0];
        assert_eq!(e.uid, "career-os-evt-1");
        assert_eq!(e.kind, EventKind::Interview);
        assert_eq!(e.title, "Acme: System Design");
        assert_eq!(e.starts_at, "2026-12-10T15:00:00Z");
        assert_eq!(e.ends_at, "2026-12-10T15:45:00Z");
        assert_eq!(e.location.as_deref(), Some("Zoom"));
        assert_eq!(e.notes.as_deref(), Some("Review distributed locks"));
        assert!(!e.cancelled);
    }

    #[test]
    fn todo_round_trip_with_valarm_until_completed() {
        let spec = TodoSpec {
            uid: "career-os-todo-1".into(),
            job_id: Some("job-2".into()),
            title: "Follow up with Globex".into(),
            due_at: Some(dt("2026-12-11T16:00:00Z")),
            notes: Some("Ping recruiter".into()),
            status: TodoStatusSpec::Completed,
            completed_at: Some(dt("2026-12-11T17:00:00Z")),
            alarms: vec![AlarmSpec {
                trigger_offset_minutes: -30,
                description: "Follow-up due soon".into(),
            }],
        };

        let ics = render_todo_ics(&spec);
        assert!(ics.contains("BEGIN:VTODO"));
        assert!(ics.contains("STATUS:COMPLETED"));
        // A completed item no longer alerts.
        assert!(!ics.contains("BEGIN:VALARM"));

        let open = render_todo_ics(&TodoSpec {
            status: TodoStatusSpec::NeedsAction,
            completed_at: None,
            ..spec.clone()
        });
        assert!(open.contains("BEGIN:VALARM"));
        assert!(open.contains("TRIGGER;RELATED=END:-PT1800S"));

        let parsed = parse_calendar_ics(&ics).unwrap();
        assert_eq!(parsed.todos.len(), 1);
        let t = &parsed.todos[0];
        assert_eq!(t.uid, "career-os-todo-1");
        assert_eq!(t.status, TodoStatusSpec::Completed);
        assert_eq!(t.due_at.as_deref(), Some("2026-12-11T16:00:00Z"));
        assert_eq!(t.completed_at.as_deref(), Some("2026-12-11T17:00:00Z"));
    }

    #[test]
    fn normalizes_tzid_all_day_and_cancelled_events() {
        let raw = concat!(
            "BEGIN:VCALENDAR\r\n",
            "VERSION:2.0\r\n",
            "PRODID:-//Apple Inc.//macOS Calendar//EN\r\n",
            "BEGIN:VEVENT\r\n",
            "UID:apple-tz-1\r\n",
            "SUMMARY:Example Co Prep Session\r\n",
            "DTSTART;TZID=America/New_York:20261215T100000\r\n",
            "DTEND;TZID=America/New_York:20261215T103000\r\n",
            "LOCATION:https://meet.example.com/123\r\n",
            "END:VEVENT\r\n",
            "BEGIN:VEVENT\r\n",
            "UID:apple-allday-2\r\n",
            "SUMMARY:Onsite Day\r\n",
            "DTSTART;VALUE=DATE:20261220\r\n",
            "STATUS:CANCELLED\r\n",
            "END:VEVENT\r\n",
            "END:VCALENDAR\r\n",
        );

        let parsed = parse_calendar_ics(raw).unwrap();
        assert_eq!(parsed.events.len(), 2);
        // America/New_York in December is EST (UTC-5).
        assert_eq!(parsed.events[0].kind, EventKind::Prep);
        assert_eq!(parsed.events[0].starts_at, "2026-12-15T15:00:00Z");
        assert_eq!(parsed.events[0].ends_at, "2026-12-15T15:30:00Z");
        assert_eq!(
            parsed.events[0].location.as_deref(),
            Some("https://meet.example.com/123")
        );

        assert_eq!(parsed.events[1].starts_at, "2026-12-20T00:00:00Z");
        assert_eq!(parsed.events[1].ends_at, "2026-12-21T00:00:00Z");
        assert!(parsed.events[1].cancelled);
    }
}
