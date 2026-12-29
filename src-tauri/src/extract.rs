//! Needle 3 extraction helpers: tool declarations, system facts and tool-call parsing.
//! Everything here is pure (no engine calls) so it is unit tested on every platform.
//!
//! Engine facts used (docs.rs/cactus-sys, cactus.h; Needle 3 blog guides):
//! * `cactus_init(system_prompt, tools_json, tool_index_path) -> tokens (>0) | <0`. Tool declarations
//!   are FLAT objects `{name, description, parameters, triggers?}` (not OpenAI-nested). The engine does
//!   not validate `tools_json`, so we build it from `serde_json` only.
//! * `cactus_complete(input, pcm, samples, max_new_tokens, out, out_capacity) -> tokens | <0`. The
//!   output is a JSON envelope: `{"type":"call","success":true,"function_calls":[{"name","arguments"}],
//!   "suppressed_calls":[...],"reasoning":"..","confidence":0.94,..}`. An empty `function_calls` is the
//!   refusal. The envelope is silently truncated when `out` is too small (surfaces as unparsable JSON).
//! * System facts look like `date: 2026-07-21 Tue 14:30`; they are facts, not instructions.
//!
//! NOT documented anywhere I could find: the exact tool names the model prefers and whether `pattern`
//! constraints are accepted for every regex dialect, so the schema below only uses `type`, `enum`,
//! `minimum`/`maximum`, `maxLength` and descriptions, and the parser fails soft.

// Only called from the Android build (still unit tested everywhere).
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use serde_json::{json, Map, Value};

pub const CATEGORIES: [&str; 11] = [
    "Food", "Travel", "Shopping", "Utilities", "Health", "Entertainment", "Income", "Groceries", "Social", "Clothing", "Other",
];
pub const MAX_INPUT_CHARS: usize = 4000;
const MAX_ACTIONS: usize = 10;
const MAX_AGENDA_TITLE: usize = 200;
const MAX_NOTE_TITLE: usize = 200;
const MAX_NOTE_CONTENT: usize = 5000;
const MAX_DESCRIPTION: usize = 300;
const MAX_GLASSES: i64 = 20;
const MAX_AMOUNT: f64 = 100_000_000.0;

/// `(action kind, tool name)`; the model sees the tool name, the web layer the kind.
const TOOLS: [(&str, &str); 4] = [
    ("agenda", "add_agenda_item"),
    ("expense", "log_expense"),
    ("note", "save_note"),
    ("water", "log_water"),
];

fn tool_json(kind: &str) -> Option<Value> {
    Some(match kind {
        "agenda" => json!({
            "name": "add_agenda_item",
            "description": "Add an appointment, meeting, reminder or task to the calendar on a date, optionally at a time",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "maxLength": MAX_AGENDA_TITLE, "description": "what the event is, e.g. Dentist" },
                    "date": { "type": "string", "description": "ISO date YYYY-MM-DD, resolved from the date fact" },
                    "time": { "type": "string", "description": "24-hour time HH:mm" }
                },
                "required": ["title", "date"]
            }
        }),
        "expense" => json!({
            "name": "log_expense",
            "description": "Record money spent or money received",
            "parameters": {
                "type": "object",
                "properties": {
                    "amount": { "type": "number", "minimum": 0.01, "maximum": MAX_AMOUNT, "description": "amount in major currency units, no symbol" },
                    "description": { "type": "string", "maxLength": MAX_DESCRIPTION, "description": "what it was for, e.g. Lunch" },
                    "category": { "type": "string", "enum": CATEGORIES, "description": "spending category" },
                    "type": { "type": "string", "enum": ["expense", "income"], "description": "income if money was received, otherwise expense" }
                },
                "required": ["amount", "description"]
            }
        }),
        "note" => json!({
            "name": "save_note",
            "description": "Save a note, idea or piece of information to remember",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "maxLength": MAX_NOTE_TITLE, "description": "short title" },
                    "content": { "type": "string", "maxLength": MAX_NOTE_CONTENT, "description": "the text to remember, copied from the request" }
                },
                "required": ["content"]
            }
        }),
        "water" => json!({
            "name": "log_water",
            "description": "Log glasses of water drunk",
            "parameters": {
                "type": "object",
                "properties": {
                    "glasses": { "type": "integer", "minimum": 1, "maximum": MAX_GLASSES, "description": "number of glasses" }
                },
                "required": ["glasses"]
            }
        }),
        _ => return None,
    })
}

/// The `tools_json` document for `cactus_init`, or `None` when no allowed kind is known.
pub fn build_tools_json(schema: &[String]) -> Option<String> {
    let mut tools = Vec::new();
    for (kind, _) in TOOLS {
        if schema.iter().any(|s| s == kind) {
            tools.extend(tool_json(kind));
        }
    }
    if tools.is_empty() {
        None
    } else {
        Some(Value::Array(tools).to_string())
    }
}

// ---- dates -------------------------------------------------------------------------------------

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap(y) => 29,
        2 => 28,
        _ => 0,
    }
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Parses `YYYY-MM-DD` (also `/` or `.` separators) into a validated calendar date.
pub fn parse_ymd(s: &str) -> Option<(i64, i64, i64)> {
    let parts: Vec<&str> = s.trim().split(['-', '/', '.']).collect();
    if parts.len() != 3 || parts[0].len() != 4 || parts[1].is_empty() || parts[1].len() > 2 || parts[2].is_empty() || parts[2].len() > 2 {
        return None;
    }
    let (y, m, d) = (parts[0].parse::<i64>().ok()?, parts[1].parse::<i64>().ok()?, parts[2].parse::<i64>().ok()?);
    if !(1900..=2200).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return None;
    }
    Some((y, m, d))
}

fn fmt_ymd((y, m, d): (i64, i64, i64)) -> String {
    format!("{y:04}-{m:02}-{d:02}")
}

/// `2026-12-29` -> `date: 2026-12-29 Tue` (the system fact Needle resolves relative dates against).
pub fn date_fact(today: &str) -> Option<String> {
    let (y, m, d) = parse_ymd(today)?;
    // 1970-01-01 was a Thursday.
    let names = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    let wd = names[days_from_civil(y, m, d).rem_euclid(7) as usize];
    Some(format!("date: {} {wd}", fmt_ymd((y, m, d))))
}

/// Normalises a model-written date to `YYYY-MM-DD`; also resolves today/tomorrow/yesterday.
pub fn normalize_date(raw: &str, today: &str) -> Option<String> {
    let lower = raw.trim().to_lowercase();
    let offset = match lower.as_str() {
        "today" => Some(0),
        "tomorrow" => Some(1),
        "yesterday" => Some(-1),
        _ => None,
    };
    if let Some(off) = offset {
        let (y, m, d) = parse_ymd(today)?;
        return Some(fmt_ymd(civil_from_days(days_from_civil(y, m, d) + off)));
    }
    // Tolerate a trailing time ("2026-12-30T16:00:00").
    let date_part = lower.split(['t', ' ']).next().unwrap_or("");
    parse_ymd(date_part).map(fmt_ymd)
}

/// Normalises `16:00`, `4:30 pm`, `4pm`, `16.30` or `1600` to `HH:mm`; `None` when it is not a time.
pub fn normalize_time(raw: &str) -> Option<String> {
    let s = raw.trim().to_lowercase().replace('.', ":");
    let s = s.trim_end_matches(|c: char| c == 'h').trim().to_string();
    let (body, meridiem) = if let Some(b) = s.strip_suffix("pm") {
        (b.trim().to_string(), Some(true))
    } else if let Some(b) = s.strip_suffix("am") {
        (b.trim().to_string(), Some(false))
    } else {
        (s.clone(), None)
    };
    let (h, m) = if let Some((h, m)) = body.split_once(':') {
        let m = m.split(':').next().unwrap_or(m); // drop seconds
        if m.len() != 2 {
            return None;
        }
        (h.trim().parse::<u32>().ok()?, m.parse::<u32>().ok()?)
    } else if body.len() == 4 && body.bytes().all(|b| b.is_ascii_digit()) {
        (body[..2].parse().ok()?, body[2..].parse().ok()?)
    } else if meridiem.is_some() && !body.is_empty() && body.len() <= 2 && body.bytes().all(|b| b.is_ascii_digit()) {
        (body.parse().ok()?, 0)
    } else {
        return None;
    };
    if m > 59 {
        return None;
    }
    let h = match meridiem {
        Some(pm) => {
            if !(1..=12).contains(&h) {
                return None;
            }
            (h % 12) + if pm { 12 } else { 0 }
        }
        None => h,
    };
    if h > 23 {
        return None;
    }
    Some(format!("{h:02}:{m:02}"))
}

// ---- tool-call parsing ---------------------------------------------------------------------------

fn clamp_chars(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect::<String>().trim().to_string()
}

fn text_field(args: &Map<String, Value>, key: &str, max: usize) -> Option<String> {
    let v = args.get(key)?.as_str()?;
    let t = clamp_chars(v, max);
    if t.is_empty() {
        None
    } else {
        Some(t)
    }
}

fn parse_amount(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => {
            let cleaned: String = s.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == '-').collect();
            cleaned.parse::<f64>().ok()?
        }
        _ => return None,
    };
    if n.is_finite() && n > 0.0 && n <= MAX_AMOUNT {
        Some((n * 100.0).round() / 100.0)
    } else {
        None
    }
}

fn canonical_category(raw: &str) -> Option<&'static str> {
    CATEGORIES.iter().copied().find(|c| c.eq_ignore_ascii_case(raw.trim()))
}

/// Converts one `{name, arguments}` call into a contract action; `None` when malformed.
fn call_to_action(call: &Value, today: &str, confidence: Option<f64>) -> Option<Value> {
    let name = call.get("name")?.as_str()?;
    let kind = TOOLS.iter().find(|(_, n)| *n == name)?.0;
    // Arguments may arrive as an object or as a JSON string.
    let parsed;
    let args = match call.get("arguments")? {
        Value::Object(o) => o,
        Value::String(s) => {
            parsed = serde_json::from_str::<Value>(s).ok()?;
            parsed.as_object()?
        }
        _ => return None,
    };
    let mut action = match kind {
        "agenda" => {
            let title = text_field(args, "title", MAX_AGENDA_TITLE)?;
            let date = normalize_date(args.get("date")?.as_str()?, today)?;
            let mut a = json!({ "kind": "agenda", "title": title, "date": date });
            if let Some(t) = args.get("time").and_then(Value::as_str).and_then(normalize_time) {
                a["time"] = json!(t);
            }
            a
        }
        "expense" => {
            let amount = parse_amount(args.get("amount")?)?;
            let description = text_field(args, "description", MAX_DESCRIPTION)?;
            let income = args.get("type").and_then(Value::as_str).map(|t| t.trim().eq_ignore_ascii_case("income")).unwrap_or(false);
            let category = args
                .get("category")
                .and_then(Value::as_str)
                .and_then(canonical_category)
                .unwrap_or(if income { "Income" } else { "Other" });
            json!({ "kind": "expense", "amount": amount, "description": description, "category": category,
                    "type": if income { "income" } else { "expense" } })
        }
        "note" => {
            let content = text_field(args, "content", MAX_NOTE_CONTENT)?;
            let title = text_field(args, "title", MAX_NOTE_TITLE).unwrap_or_else(|| clamp_chars(&content, 60));
            json!({ "kind": "note", "title": title, "content": content })
        }
        _ => {
            let g = args.get("glasses")?;
            let n = g.as_i64().or_else(|| g.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)).or_else(|| g.as_str()?.trim().parse().ok())?;
            if !(1..=MAX_GLASSES).contains(&n) {
                return None;
            }
            json!({ "kind": "water", "glasses": n })
        }
    };
    if let Some(c) = confidence {
        action["confidence"] = json!(c);
    }
    Some(action)
}

/// Parses the `cactus_complete` envelope into contract actions. Fails soft: malformed calls are
/// dropped and a refusal yields an empty list. `Err` only when the envelope itself is unusable.
pub fn parse_actions(raw: &[u8], allowed: &[String], today: &str) -> Result<Vec<Value>, String> {
    let end = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
    let env: Value = serde_json::from_slice(&raw[..end]).map_err(|e| format!("engine returned invalid JSON: {e}"))?;
    if env.get("success").and_then(Value::as_bool) == Some(false) || env.get("type").and_then(Value::as_str) == Some("error") {
        let msg = env.get("error").and_then(Value::as_str).unwrap_or("extraction failed");
        return Err(msg.to_string());
    }
    let confidence = env.get("confidence").and_then(Value::as_f64).filter(|c| c.is_finite()).map(|c| (c.clamp(0.0, 1.0) * 100.0).round() / 100.0);
    let calls = match env.get("function_calls").and_then(Value::as_array) {
        Some(c) => c,
        None => return Ok(vec![]),
    };
    let mut out = Vec::new();
    for call in calls {
        if out.len() >= MAX_ACTIONS {
            break;
        }
        if let Some(a) = call_to_action(call, today, confidence) {
            let kind = a.get("kind").and_then(Value::as_str).unwrap_or("");
            if allowed.iter().any(|k| k == kind) {
                out.push(a);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<String> {
        ["agenda", "expense", "note", "water"].iter().map(|s| s.to_string()).collect()
    }

    fn envelope(calls: Value) -> Vec<u8> {
        json!({ "type": "call", "success": true, "function_calls": calls, "suppressed_calls": [], "confidence": 0.94 }).to_string().into_bytes()
    }

    #[test]
    fn tools_json_is_flat_and_filtered_by_schema() {
        let all_tools: Value = serde_json::from_str(&build_tools_json(&all()).unwrap()).unwrap();
        let names: Vec<&str> = all_tools.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["add_agenda_item", "log_expense", "save_note", "log_water"]);
        assert!(all_tools[0].get("function").is_none() && all_tools[0]["parameters"]["required"][0] == "title");
        let only: Value = serde_json::from_str(&build_tools_json(&["water".to_string(), "bogus".to_string()]).unwrap()).unwrap();
        assert_eq!(only.as_array().unwrap().len(), 1);
        assert!(build_tools_json(&["bogus".to_string()]).is_none());
        assert!(build_tools_json(&[]).is_none());
    }

    #[test]
    fn date_fact_has_weekday() {
        assert_eq!(date_fact("2026-12-29").unwrap(), "date: 2026-12-29 Tue");
        assert_eq!(date_fact("2024-02-29").unwrap(), "date: 2024-02-29 Thu");
        assert!(date_fact("2026-02-30").is_none());
    }

    #[test]
    fn normalises_dates() {
        let t = "2026-12-29";
        assert_eq!(normalize_date("2026-12-30", t).unwrap(), "2026-12-30");
        assert_eq!(normalize_date("2026/1/5", t).unwrap(), "2026-01-05");
        assert_eq!(normalize_date("Tomorrow", t).unwrap(), "2026-12-30");
        assert_eq!(normalize_date("tomorrow", "2026-12-31").unwrap(), "2027-01-01");
        assert_eq!(normalize_date("yesterday", "2026-03-01").unwrap(), "2026-02-28");
        assert_eq!(normalize_date("2026-12-30T16:00:00", t).unwrap(), "2026-12-30");
        assert!(normalize_date("2026-13-01", t).is_none());
        assert!(normalize_date("2026-02-29", t).is_none());
        assert!(normalize_date("next tuesday", t).is_none());
    }

    #[test]
    fn normalises_times() {
        assert_eq!(normalize_time("16:00").unwrap(), "16:00");
        assert_eq!(normalize_time("4:30 pm").unwrap(), "16:30");
        assert_eq!(normalize_time("4pm").unwrap(), "16:00");
        assert_eq!(normalize_time("12am").unwrap(), "00:00");
        assert_eq!(normalize_time("12:15PM").unwrap(), "12:15");
        assert_eq!(normalize_time("9.05").unwrap(), "09:05");
        assert_eq!(normalize_time("1600").unwrap(), "16:00");
        assert_eq!(normalize_time("07:30:00").unwrap(), "07:30");
        assert!(normalize_time("25:00").is_none());
        assert!(normalize_time("13pm").is_none());
        assert!(normalize_time("noon").is_none());
        assert!(normalize_time("").is_none());
    }

    #[test]
    fn parses_all_four_kinds() {
        let raw = envelope(json!([
            { "name": "add_agenda_item", "arguments": { "title": "Dentist", "date": "2026-12-30", "time": "4pm" } },
            { "name": "log_expense", "arguments": { "amount": 250, "description": "Lunch", "category": "food" } },
            { "name": "save_note", "arguments": { "content": "wifi password is blue42" } },
            { "name": "log_water", "arguments": { "glasses": 2 } }
        ]));
        let a = parse_actions(&raw, &all(), "2026-12-29").unwrap();
        assert_eq!(a.len(), 4);
        assert_eq!(a[0], json!({ "kind": "agenda", "title": "Dentist", "date": "2026-12-30", "time": "16:00", "confidence": 0.94 }));
        assert_eq!(a[1]["category"], "Food");
        assert_eq!(a[1]["type"], "expense");
        assert_eq!(a[2]["title"], "wifi password is blue42");
        assert_eq!(a[3], json!({ "kind": "water", "glasses": 2, "confidence": 0.94 }));
    }

    #[test]
    fn drops_malformed_and_disallowed_calls() {
        let raw = envelope(json!([
            { "name": "add_agenda_item", "arguments": { "title": "", "date": "2026-12-30" } },
            { "name": "add_agenda_item", "arguments": { "title": "X", "date": "garbage" } },
            { "name": "log_expense", "arguments": { "amount": -5, "description": "Lunch" } },
            { "name": "log_expense", "arguments": { "amount": "abc", "description": "Lunch" } },
            { "name": "log_water", "arguments": { "glasses": 0 } },
            { "name": "log_water", "arguments": { "glasses": 99 } },
            { "name": "unknown_tool", "arguments": {} },
            { "name": "log_water" },
            "nonsense",
            { "name": "log_water", "arguments": { "glasses": 3 } }
        ]));
        let a = parse_actions(&raw, &["water".to_string()], "2026-12-29").unwrap();
        assert_eq!(a.len(), 1);
        assert_eq!(a[0]["glasses"], 3);
        // the same envelope with water disallowed yields nothing
        assert!(parse_actions(&raw, &["note".to_string()], "2026-12-29").unwrap().is_empty());
    }

    #[test]
    fn clamps_lengths_and_cleans_values() {
        let long = "x".repeat(500);
        let raw = envelope(json!([
            { "name": "log_expense", "arguments": { "amount": "₹1,250.456", "description": long, "category": "Bogus", "type": "income" } },
            { "name": "save_note", "arguments": { "title": long, "content": "c".repeat(9000) } },
            { "name": "add_agenda_item", "arguments": "{\"title\":\"Call mom\",\"date\":\"tomorrow\",\"time\":\"99:99\"}" }
        ]));
        let a = parse_actions(&raw, &all(), "2026-12-29").unwrap();
        assert_eq!(a.len(), 3);
        assert_eq!(a[0]["amount"], 1250.46);
        assert_eq!(a[0]["description"].as_str().unwrap().chars().count(), 300);
        assert_eq!(a[0]["category"], "Income");
        assert_eq!(a[0]["type"], "income");
        assert_eq!(a[1]["title"].as_str().unwrap().chars().count(), 200);
        assert_eq!(a[1]["content"].as_str().unwrap().chars().count(), 5000);
        assert_eq!(a[2]["date"], "2026-12-30");
        assert!(a[2].get("time").is_none());
    }

    #[test]
    fn refusal_and_errors() {
        assert!(parse_actions(&envelope(json!([])), &all(), "2026-12-29").unwrap().is_empty());
        assert!(parse_actions(br#"{"type":"respond","success":true}"#, &all(), "2026-12-29").unwrap().is_empty());
        assert_eq!(
            parse_actions(br#"{"type":"error","error":"cactus_init not called"}"#, &all(), "2026-12-29").unwrap_err(),
            "cactus_init not called"
        );
        assert!(parse_actions(b"{\"type\":\"call\",\"function_calls\":[{\"na", &all(), "2026-12-29").is_err());
        assert!(parse_actions(b"", &all(), "2026-12-29").is_err());
    }

    #[test]
    fn caps_the_number_of_actions() {
        let calls: Vec<Value> = (0..25).map(|_| json!({ "name": "log_water", "arguments": { "glasses": 1 } })).collect();
        assert_eq!(parse_actions(&envelope(Value::Array(calls)), &all(), "2026-12-29").unwrap().len(), 10);
    }
}
