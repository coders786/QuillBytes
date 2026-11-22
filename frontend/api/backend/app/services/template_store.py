"""template_store — the saved-templates domain (P1).

THE SHAPE: the GitStore scope document is the durable truth
(`store/templates/{scope}.json` = {"version": n, "templates": [record...]}),
the SQLite `saved_templates` table is the per-instance mirror (instant list
views, dev/test mode). Every call returns `(records, durable)` so the API
can disclose exactly what was promised — a template saved while the store
was unreachable says so (`durable: false`) instead of lying.

The scope key is the institution id (X-Institution-Id, the same header the
compose API already binds sessions with — P7's identity work slots in
without a data migration).
"""
import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.saved_template import SavedTemplate
from app.services import git_store
from app.services.format_copier import summary_to_base_html

_DOC_NAME = "templates"


def _scope(institution_id: Optional[str]) -> str:
    return (institution_id or "default-institution").strip() or "default-institution"


def _json_load(raw: Any) -> Any:
    if raw is None or raw == "":
        return None
    if isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw)
    except Exception:  # noqa: BLE001 — a bad blob is just absent data
        return None


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _dt(value: Any) -> Optional[datetime]:
    """Parse an ISO string (the durable record's timestamps) back into a
    real datetime — SQLite's DateTime columns refuse strings."""
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and value.strip():
        try:
            return datetime.fromisoformat(value.strip())
        except Exception:  # noqa: BLE001 — junk timestamps become absent
            return None
    return None


def record_from_model(m: SavedTemplate) -> Dict[str, Any]:
    return {
        "id": m.id,
        "institution_id": m.institution_id,
        "name": m.name,
        "kind": m.kind,
        "header_json": _json_load(m.header_json),
        "fonts_json": _json_load(m.fonts_json),
        "sections_json": _json_load(m.sections_json),
        "styling_json": _json_load(m.styling_json),
        "base_html": m.base_html,
        "source": m.source,
        "source_session_id": m.source_session_id,
        "source_batch_id": m.source_batch_id,
        "use_count": int(m.use_count or 0),
        "last_used_at": _iso(m.last_used_at),
        "created_at": _iso(m.created_at),
        "updated_at": _iso(m.updated_at),
    }


def _model_from_record(db: Session, rec: Dict[str, Any]) -> SavedTemplate:
    m = SavedTemplate(
        id=rec["id"],
        institution_id=rec.get("institution_id") or "default-institution",
        name=rec.get("name") or "Untitled template",
        kind=rec.get("kind") or "paper",
        header_json=json.dumps(rec.get("header_json"), ensure_ascii=False) if rec.get("header_json") is not None else None,
        fonts_json=json.dumps(rec.get("fonts_json"), ensure_ascii=False) if rec.get("fonts_json") is not None else None,
        sections_json=json.dumps(rec.get("sections_json"), ensure_ascii=False) if rec.get("sections_json") is not None else None,
        styling_json=json.dumps(rec.get("styling_json"), ensure_ascii=False) if rec.get("styling_json") is not None else None,
        base_html=rec.get("base_html"),
        source=rec.get("source") or "manual",
        source_session_id=rec.get("source_session_id"),
        source_batch_id=rec.get("source_batch_id"),
        use_count=int(rec.get("use_count") or 0),
        last_used_at=_dt(rec.get("last_used_at")),
        created_at=_dt(rec.get("created_at")),
        updated_at=_dt(rec.get("updated_at")),
    )
    db.add(m)
    return m


def _resync_mirror(db: Session, scope: str, records: List[Dict[str, Any]]) -> None:
    """Mirror := durable doc (wholesale per-scope refresh). The mirror is a
    cache — it is allowed to lose rows the durable doc no longer has."""
    rows = db.query(SavedTemplate).filter(SavedTemplate.institution_id == scope).all()
    by_id = {r.id: r for r in rows}
    keep = set()
    for rec in records:
        rid = str(rec.get("id") or "")
        if not rid:
            continue
        keep.add(rid)
        if rid in by_id:
            m = by_id[rid]
            for attr, val in (
                ("name", rec.get("name")),
                ("kind", rec.get("kind")),
                ("header_json", rec.get("header_json")),
                ("fonts_json", rec.get("fonts_json")),
                ("sections_json", rec.get("sections_json")),
                ("styling_json", rec.get("styling_json")),
                ("base_html", rec.get("base_html")),
                ("source", rec.get("source")),
                ("source_session_id", rec.get("source_session_id")),
                ("source_batch_id", rec.get("source_batch_id")),
                ("use_count", rec.get("use_count")),
            ):
                if attr in ("header_json", "fonts_json", "sections_json", "styling_json"):
                    val = json.dumps(val, ensure_ascii=False) if val is not None else None
                elif attr == "use_count":
                    val = int(val or 0)
                elif attr in ("name", "kind", "source"):
                    val = str(val or "")
                elif attr in ("source_session_id", "source_batch_id", "base_html"):
                    val = val if isinstance(val, str) else None
                setattr(m, attr, val)
            m.updated_at = _dt(rec.get("updated_at")) or m.updated_at
            m.last_used_at = _dt(rec.get("last_used_at"))
        else:
            _model_from_record(db, rec)
    for rid, m in by_id.items():
        if rid not in keep:
            db.delete(m)
    db.commit()


def _needs_design(rec: Dict[str, Any]) -> bool:
    """A summary-only record (the old bug): no base_html but a summary body
    that a design can be built from."""
    if rec.get("base_html"):
        return False
    sections = rec.get("sections_json")
    header = rec.get("header_json")
    return (isinstance(sections, list) and len(sections) > 0) or isinstance(header, dict)


def _heal_summary(rec: Dict[str, Any]) -> Dict[str, Any]:
    """The record's saved fields in the summary shape the builder reads."""
    return {
        "name_suggestion": rec.get("name") or "Copied format",
        "kind": rec.get("kind") or "paper",
        "header": rec.get("header_json") or {},
        "fonts": rec.get("fonts_json") or {},
        "sections": rec.get("sections_json") or [],
        "styling": rec.get("styling_json") or {},
    }


def heal_missing_designs(
    db: Session, scope: str, records: List[Dict[str, Any]], durable: bool
) -> List[Dict[str, Any]]:
    """THE ONE-TIME HEAL (the summary-only dead records of the old bug):
    every saved template without a design gets the deterministic skeleton
    built from its own summary — in memory (the served list), and persisted
    once (the durable doc or the mirror row), so the door's Use enables and
    the design picker's shelf can finally lead with it. Junk bodies that
    cannot build just stay as they are — nothing crashes."""
    healed = 0
    healed_ids: set = set()
    for rec in records:
        if not _needs_design(rec):
            continue
        try:
            rec["base_html"] = summary_to_base_html(_heal_summary(rec))
            healed += 1
            healed_ids.add(str(rec.get("id")))
        except Exception:  # noqa: BLE001 — a heal never breaks the list
            rec["base_html"] = None
    if not healed:
        return records

    if durable and git_store.enabled():
        try:
            def _mut(d: Dict[str, Any]) -> Dict[str, Any]:
                tpls = d.get("templates", [])
                for r in tpls:
                    if isinstance(r, dict) and str(r.get("id")) in healed_ids:
                        match = next(
                            (x for x in records if str(x.get("id")) == str(r.get("id"))),
                            None,
                        )
                        if match:
                            r["base_html"] = match["base_html"]
                return d

            git_store.mutate_doc(
                scope, _DOC_NAME, _mut, "heal summary-only template designs"
            )
        except git_store.GitStoreError:
            pass  # the in-memory heal still serves this list
    else:
        try:
            for m in db.query(SavedTemplate).filter(SavedTemplate.institution_id == scope).all():
                rec = next((r for r in records if str(r.get("id")) == str(m.id)), None)
                if rec and rec.get("base_html") and not m.base_html:
                    m.base_html = rec["base_html"]
            db.commit()
        except Exception:  # noqa: BLE001 — the mirror is a cache
            db.rollback()
    return records


def list_templates(db: Session, institution_id: Optional[str], kind: Optional[str] = None) -> Tuple[List[Dict[str, Any]], bool]:
    scope = _scope(institution_id)
    durable = False
    records: Optional[List[Dict[str, Any]]] = None
    if git_store.enabled():
        try:
            doc, _sha = git_store.read_doc(scope, _DOC_NAME)
            records = [r for r in (doc or {}).get("templates", []) if isinstance(r, dict)]
            _resync_mirror(db, scope, records)
            durable = True
        except git_store.GitStoreError:
            records = None
    if records is None:
        rows = (
            db.query(SavedTemplate)
            .filter(SavedTemplate.institution_id == scope)
            .order_by(SavedTemplate.updated_at.desc())
            .all()
        )
        records = [record_from_model(m) for m in rows]
    if kind:
        records = [r for r in records if r.get("kind") == kind]
    records = heal_missing_designs(db, scope, records, durable)
    records.sort(key=lambda r: str(r.get("updated_at") or ""), reverse=True)
    return records, durable


def get_template(db: Session, institution_id: Optional[str], template_id: str) -> Optional[Dict[str, Any]]:
    recs, _d = list_templates(db, institution_id)
    for r in recs:
        if r.get("id") == template_id:
            return r
    return None


def create_template(db: Session, institution_id: Optional[str], fields: Dict[str, Any]) -> Tuple[Dict[str, Any], bool]:
    import uuid

    now = datetime.now(timezone.utc)
    rec: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "institution_id": _scope(institution_id),
        "name": (fields.get("name") or "Untitled template")[:255],
        "kind": fields.get("kind") if fields.get("kind") in ("paper", "document") else "paper",
        "header_json": fields.get("header_json"),
        "fonts_json": fields.get("fonts_json"),
        "sections_json": fields.get("sections_json"),
        "styling_json": fields.get("styling_json"),
        "base_html": fields.get("base_html") if isinstance(fields.get("base_html"), str) else None,
        "source": fields.get("source") if fields.get("source") in ("manual", "copied") else "manual",
        "source_session_id": fields.get("source_session_id"),
        "source_batch_id": fields.get("source_batch_id"),
        "use_count": 0,
        "last_used_at": None,
        "created_at": _iso(now),
        "updated_at": _iso(now),
    }
    durable = False
    if git_store.enabled():
        try:
            doc = git_store.mutate_doc(
                _scope(institution_id),
                _DOC_NAME,
                lambda d: {**d, "templates": [r for r in d.get("templates", []) if isinstance(r, dict)] + [rec]},
                f"save template {rec['name'][:60]}",
                default_factory=lambda: {"version": 1, "templates": []},
            )
            _resync_mirror(db, _scope(institution_id), [r for r in doc.get("templates", []) if isinstance(r, dict)])
            durable = True
        except git_store.GitStoreError:
            pass
    if not durable:
        m = _model_from_record(db, rec)
        db.commit()
        db.refresh(m)
        rec = record_from_model(m)
    return rec, durable


def _apply_patch(rec: Dict[str, Any], patch: Dict[str, Any]) -> None:
    rec["updated_at"] = _iso(datetime.now(timezone.utc))
    if patch.get("name"):
        rec["name"] = str(patch["name"])[:255]
    if patch.get("kind") in ("paper", "document"):
        rec["kind"] = patch["kind"]
    for fld in ("header_json", "fonts_json", "sections_json", "styling_json"):
        if fld in patch and patch[fld] is not None:
            rec[fld] = patch[fld]
    if "base_html" in patch:
        rec["base_html"] = patch["base_html"] if isinstance(patch["base_html"], str) else None


def update_template(db: Session, institution_id: Optional[str], template_id: str, patch: Dict[str, Any]) -> Optional[Tuple[Dict[str, Any], bool]]:
    scope = _scope(institution_id)
    durable = False
    rec: Optional[Dict[str, Any]] = None
    if git_store.enabled():
        try:
            def _mut(d: Dict[str, Any]) -> Dict[str, Any]:
                nonlocal rec
                tpls = [r for r in d.get("templates", []) if isinstance(r, dict)]
                for r in tpls:
                    if r.get("id") == template_id:
                        _apply_patch(r, patch)
                        rec = r
                        break
                return {**d, "templates": tpls}

            doc = git_store.mutate_doc(scope, _DOC_NAME, _mut, f"edit template {template_id[:8]}")
            durable = rec is not None
            if rec is not None:
                _resync_mirror(db, scope, [r for r in doc.get("templates", []) if isinstance(r, dict)])
        except git_store.GitStoreError:
            durable = False
    if rec is None:
        m = db.query(SavedTemplate).filter(SavedTemplate.id == template_id, SavedTemplate.institution_id == scope).first()
        if m is None:
            return None
        rec = record_from_model(m)
        _apply_patch(rec, patch)
        m.name = rec["name"]
        m.kind = rec["kind"]
        m.header_json = json.dumps(rec["header_json"], ensure_ascii=False) if rec["header_json"] is not None else None
        m.fonts_json = json.dumps(rec["fonts_json"], ensure_ascii=False) if rec["fonts_json"] is not None else None
        m.sections_json = json.dumps(rec["sections_json"], ensure_ascii=False) if rec["sections_json"] is not None else None
        m.styling_json = json.dumps(rec["styling_json"], ensure_ascii=False) if rec["styling_json"] is not None else None
        m.base_html = rec["base_html"]
        m.updated_at = _dt(rec["updated_at"]) or m.updated_at
        db.commit()
        db.refresh(m)
        rec = record_from_model(m)
    return rec, durable


def delete_template(db: Session, institution_id: Optional[str], template_id: str) -> bool:
    scope = _scope(institution_id)
    found = False
    if git_store.enabled():
        try:
            def _mut(d: Dict[str, Any]) -> Dict[str, Any]:
                nonlocal found
                tpls = [r for r in d.get("templates", []) if isinstance(r, dict)]
                keep = [r for r in tpls if r.get("id") != template_id]
                found = found or len(keep) != len(tpls)
                return {**d, "templates": keep}

            doc = git_store.mutate_doc(scope, _DOC_NAME, _mut, f"delete template {template_id[:8]}")
            if found:
                _resync_mirror(db, scope, [r for r in doc.get("templates", []) if isinstance(r, dict)])
                return True
        except git_store.GitStoreError:
            pass
    m = db.query(SavedTemplate).filter(SavedTemplate.id == template_id, SavedTemplate.institution_id == scope).first()
    if m is not None:
        db.delete(m)
        db.commit()
        return True
    return found


def mark_used(db: Session, institution_id: Optional[str], template_id: str) -> Optional[Tuple[Dict[str, Any], bool]]:
    """One-tap Use: bump use_count + last_used_at in the durable doc, mirror
    follows. A Use that only reached the mirror still counts locally."""
    scope = _scope(institution_id)
    now = _iso(datetime.now(timezone.utc))
    durable = False
    rec: Optional[Dict[str, Any]] = None
    if git_store.enabled():
        try:
            def _mut(d: Dict[str, Any]) -> Dict[str, Any]:
                nonlocal rec
                tpls = [r for r in d.get("templates", []) if isinstance(r, dict)]
                for r in tpls:
                    if r.get("id") == template_id:
                        r["use_count"] = int(r.get("use_count") or 0) + 1
                        r["last_used_at"] = now
                        r["updated_at"] = now
                        rec = r
                        break
                return {**d, "templates": tpls}

            doc = git_store.mutate_doc(scope, _DOC_NAME, _mut, f"use template {template_id[:8]}")
            durable = rec is not None
            if rec is not None:
                _resync_mirror(db, scope, [r for r in doc.get("templates", []) if isinstance(r, dict)])
        except git_store.GitStoreError:
            durable = False
    if rec is None:
        m = db.query(SavedTemplate).filter(SavedTemplate.id == template_id, SavedTemplate.institution_id == scope).first()
        if m is None:
            return None
        m.use_count = int(m.use_count or 0) + 1
        m.last_used_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(m)
        rec = record_from_model(m)
    return rec, durable
