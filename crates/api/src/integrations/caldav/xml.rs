//! XML builders and XXE/DTD-safe `roxmltree` Multi-Status parsers for CalDAV.

use roxmltree::{Document, Node};

use crate::error::AppError;

const NS_DAV: &str = "DAV:";
const NS_CALDAV: &str = "urn:ietf:params:xml:ns:caldav";
const NS_CALENDARSERVER: &str = "http://calendarserver.org/ns/";

pub const PROPFIND_CTAG_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:resourcetype/>
    <CS:getctag/>
    <D:sync-token/>
    <C:supported-calendar-component-set/>
  </D:prop>
</D:propfind>"#;

pub const PROPFIND_ETAGS_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:getetag/>
  </D:prop>
</D:propfind>"#;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CollectionMeta {
    pub ctag: Option<String>,
    pub sync_token: Option<String>,
    pub supported_components: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaldavItemRef {
    pub href: String,
    pub etag: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaldavObject {
    pub href: String,
    pub etag: Option<String>,
    pub calendar_data: String,
}

pub fn mkcalendar_body(display_name: &str, component: &str) -> String {
    let name = escape_xml(display_name);
    let comp = escape_xml(component);
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<C:mkcalendar xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:set>
    <D:prop>
      <D:displayname>{name}</D:displayname>
      <C:supported-calendar-component-set>
        <C:comp name="{comp}"/>
      </C:supported-calendar-component-set>
    </D:prop>
  </D:set>
</C:mkcalendar>"#
    )
}

pub fn multiget_body(hrefs: &[String]) -> String {
    let mut items = String::new();
    for href in hrefs {
        items.push_str("<D:href>");
        items.push_str(&escape_xml(href));
        items.push_str("</D:href>");
    }
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<C:calendar-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  {items}
</C:calendar-multiget>"#
    )
}

fn escape_xml(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn parse_doc(xml: &str) -> Result<Document<'_>, AppError> {
    Document::parse(xml)
        .map_err(|e| AppError::Upstream(format!("invalid CalDAV XML response: {e}")))
}

fn has_tag(node: Node<'_, '_>, ns: &str, local: &str) -> bool {
    node.is_element() && node.tag_name().name() == local && node.tag_name().namespace() == Some(ns)
}

fn first_descendant<'a>(node: Node<'a, 'a>, ns: &str, local: &str) -> Option<Node<'a, 'a>> {
    node.descendants().find(|n| has_tag(*n, ns, local))
}

fn text_of(node: Node<'_, '_>) -> Option<String> {
    let text = node.text()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn propstat_is_ok(propstat: Node<'_, '_>) -> bool {
    let Some(status) = first_descendant(propstat, NS_DAV, "status") else {
        return true;
    };
    status
        .text()
        .is_some_and(|s| s.contains(" 200 ") || s.trim().ends_with(" 200"))
}

pub fn parse_collection_meta(xml: &str) -> Result<CollectionMeta, AppError> {
    let doc = parse_doc(xml)?;
    let mut meta = CollectionMeta::default();

    for response in doc
        .descendants()
        .filter(|n| has_tag(*n, NS_DAV, "response"))
    {
        for propstat in response
            .children()
            .filter(|n| has_tag(*n, NS_DAV, "propstat") && propstat_is_ok(*n))
        {
            if meta.ctag.is_none() {
                meta.ctag =
                    first_descendant(propstat, NS_CALENDARSERVER, "getctag").and_then(text_of);
            }
            if meta.sync_token.is_none() {
                meta.sync_token =
                    first_descendant(propstat, NS_DAV, "sync-token").and_then(text_of);
            }
            if let Some(set) =
                first_descendant(propstat, NS_CALDAV, "supported-calendar-component-set")
            {
                for comp in set.children().filter(|n| has_tag(*n, NS_CALDAV, "comp")) {
                    if let Some(name) = comp.attribute("name") {
                        meta.supported_components.push(name.to_string());
                    }
                }
            }
        }
    }
    Ok(meta)
}

pub fn parse_etag_list(xml: &str) -> Result<Vec<CaldavItemRef>, AppError> {
    let doc = parse_doc(xml)?;
    let mut items = Vec::new();

    for response in doc
        .descendants()
        .filter(|n| has_tag(*n, NS_DAV, "response"))
    {
        let Some(href) = first_descendant(response, NS_DAV, "href").and_then(text_of) else {
            continue;
        };
        if href.ends_with('/') {
            continue;
        }
        for propstat in response
            .children()
            .filter(|n| has_tag(*n, NS_DAV, "propstat") && propstat_is_ok(*n))
        {
            if let Some(etag) = first_descendant(propstat, NS_DAV, "getetag").and_then(text_of) {
                items.push(CaldavItemRef {
                    href: href.clone(),
                    etag,
                });
                break;
            }
        }
    }
    Ok(items)
}

pub fn parse_multiget_responses(xml: &str) -> Result<Vec<CaldavObject>, AppError> {
    let doc = parse_doc(xml)?;
    let mut out = Vec::new();

    for response in doc
        .descendants()
        .filter(|n| has_tag(*n, NS_DAV, "response"))
    {
        let Some(href) = first_descendant(response, NS_DAV, "href").and_then(text_of) else {
            continue;
        };
        for propstat in response
            .children()
            .filter(|n| has_tag(*n, NS_DAV, "propstat") && propstat_is_ok(*n))
        {
            let Some(cal_node) = first_descendant(propstat, NS_CALDAV, "calendar-data") else {
                continue;
            };
            let data: String = cal_node
                .children()
                .filter(|n| n.is_text())
                .filter_map(|n| n.text())
                .collect();
            if data.trim().is_empty() {
                continue;
            }
            let etag = first_descendant(propstat, NS_DAV, "getetag").and_then(text_of);
            out.push(CaldavObject {
                href: href.clone(),
                etag,
                calendar_data: data,
            });
            break;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mkcalendar_and_multiget_templates_escape_xml() {
        let mk = mkcalendar_body("Career & Interviews <1>", "VEVENT");
        assert!(mk.contains("Career &amp; Interviews &lt;1&gt;"));
        assert!(mk.contains(r#"<C:comp name="VEVENT"/>"#));

        let mg = multiget_body(&["/u/interviews/a&b.ics".into()]);
        assert!(mg.contains("<D:href>/u/interviews/a&amp;b.ics</D:href>"));
    }

    #[test]
    fn parses_radicale_default_and_prefixed_namespaces() {
        let ctag_xml = r#"<?xml version="1.0"?>
<multistatus xmlns="DAV:" xmlns:CS="http://calendarserver.org/ns/" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <response>
    <href>/demo_user/interviews/</href>
    <propstat>
      <prop>
        <CS:getctag>"ctag-42"</CS:getctag>
        <sync-token>http://radicale.org/ns/sync/42</sync-token>
        <C:supported-calendar-component-set>
          <C:comp name="VEVENT"/>
        </C:supported-calendar-component-set>
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>"#;

        let meta = parse_collection_meta(ctag_xml).unwrap();
        assert_eq!(meta.ctag.as_deref(), Some("\"ctag-42\""));
        assert_eq!(
            meta.sync_token.as_deref(),
            Some("http://radicale.org/ns/sync/42")
        );
        assert_eq!(meta.supported_components, ["VEVENT"]);

        let etag_xml = r#"<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/demo_user/interviews/</D:href>
    <D:propstat>
      <D:prop><D:getetag/></D:prop>
      <D:status>HTTP/1.1 404 Not Found</D:status>
    </D:propstat>
  </D:response>
  <D:response>
    <D:href>/demo_user/interviews/evt-1.ics</D:href>
    <D:propstat>
      <D:prop><D:getetag>"etag-1"</D:getetag></D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>
</D:multistatus>"#;

        let refs = parse_etag_list(etag_xml).unwrap();
        assert_eq!(
            refs,
            [CaldavItemRef {
                href: "/demo_user/interviews/evt-1.ics".into(),
                etag: "\"etag-1\"".into()
            }]
        );

        let multiget_xml = r#"<?xml version="1.0"?>
<multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <response>
    <href>/demo_user/interviews/evt-1.ics</href>
    <propstat>
      <prop>
        <getetag>"etag-1"</getetag>
        <C:calendar-data>BEGIN:VCALENDAR
VERSION:2.0
END:VCALENDAR
</C:calendar-data>
      </prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>"#;
        let objs = parse_multiget_responses(multiget_xml).unwrap();
        assert_eq!(objs.len(), 1);
        assert_eq!(objs[0].etag.as_deref(), Some("\"etag-1\""));
        assert!(objs[0].calendar_data.contains("BEGIN:VCALENDAR"));
    }

    #[test]
    fn rejects_doctype_xxe_payloads() {
        let evil = r#"<?xml version="1.0"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<multistatus xmlns="DAV:"><response><href>&xxe;</href></response></multistatus>"#;
        assert!(parse_collection_meta(evil).is_err());
        assert!(parse_etag_list(evil).is_err());
        assert!(parse_multiget_responses(evil).is_err());
    }
}
