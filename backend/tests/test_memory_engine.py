import pytest
from app.services.memory_engine import InstitutionalMemoryService
from app.schemas.memory import MemoryEntryCreate, MemoryEntryUpdate, MemoryCategory
from app.models.institution import Institution

def test_memory_crud_and_chatgpt_style_management(db_session):
    inst = Institution(name="Mirpurkhas Model School", code="MMS-01")
    db_session.add(inst)
    db_session.commit()

    # 1. Create
    create_dto = MemoryEntryCreate(
        category=MemoryCategory.HANDWRITING_CONFUSION,
        title="Distinguish ٺ from ت",
        key_pattern="ٺ vs ت",
        canonical_value="Four dots arranged vertically inside bowl indicates ٺ",
        verified_by="headmaster",
        source_batch_id="batch-101",
        source_page_id="page-02"
    )
    entry = InstitutionalMemoryService.create_memory(db_session, inst.id, create_dto)
    assert entry.id is not None
    assert entry.title == "Distinguish ٺ from ت"
    assert entry.is_active is True

    # 2. List & Search
    results = InstitutionalMemoryService.list_memories(db_session, inst.id, search="dots")
    assert len(results) == 1
    assert results[0].id == entry.id

    # 3. Inline Update
    update_dto = MemoryEntryUpdate(title="Refined: Distinguish ٺ from ت with 4 dots")
    updated = InstitutionalMemoryService.update_memory(db_session, inst.id, entry.id, update_dto)
    assert updated.title == "Refined: Distinguish ٺ from ت with 4 dots"

    # 4. Toggle Active
    toggled = InstitutionalMemoryService.toggle_active(db_session, inst.id, entry.id)
    assert toggled.is_active is False
    toggled2 = InstitutionalMemoryService.toggle_active(db_session, inst.id, entry.id)
    assert toggled2.is_active is True

    # 5. Delete
    deleted = InstitutionalMemoryService.delete_memory(db_session, inst.id, entry.id)
    assert deleted is True
    assert InstitutionalMemoryService.get_memory(db_session, inst.id, entry.id) is None

def test_tenant_isolation_enforcement(db_session):
    inst_a = Institution(name="School Alpha", code="ALPHA")
    inst_b = Institution(name="School Beta", code="BETA")
    db_session.add_all([inst_a, inst_b])
    db_session.commit()

    # Create memory for Institution A
    dto_a = MemoryEntryCreate(
        category=MemoryCategory.ALIAS,
        title="School Alpha Alias",
        key_pattern="Alpha",
        canonical_value="Official School Alpha Hyderabad",
        verified_by="admin_a"
    )
    entry_a = InstitutionalMemoryService.create_memory(db_session, inst_a.id, dto_a)

    # 1. Institution B listing memories must NOT see Institution A's memory
    b_memories = InstitutionalMemoryService.list_memories(db_session, inst_b.id)
    assert len(b_memories) == 0

    # 2. Institution B attempting to get Institution A's memory by ID must return None
    b_get = InstitutionalMemoryService.get_memory(db_session, inst_b.id, entry_a.id)
    assert b_get is None

    # 3. Institution B attempting to update Institution A's memory must fail
    b_update = InstitutionalMemoryService.update_memory(
        db_session, inst_b.id, entry_a.id, MemoryEntryUpdate(title="Hacked Title")
    )
    assert b_update is None

    # Verify original unchanged
    a_get = InstitutionalMemoryService.get_memory(db_session, inst_a.id, entry_a.id)
    assert a_get.title == "School Alpha Alias"

    # 4. Institution B attempting to delete Institution A's memory must fail
    b_delete = InstitutionalMemoryService.delete_memory(db_session, inst_b.id, entry_a.id)
    assert b_delete is False
    assert InstitutionalMemoryService.get_memory(db_session, inst_a.id, entry_a.id) is not None

def test_promote_field_correction_and_compile_context(db_session):
    inst = Institution(name="Larkana High School", code="LHS-01")
    db_session.add(inst)
    db_session.commit()

    promoted = InstitutionalMemoryService.promote_field_correction(
        db=db_session,
        institution_id=inst.id,
        batch_id="b-77",
        page_id="p-1",
        key_pattern="شاهه لڪيء وارو",
        canonical_value="شاهه لطيف",
        category="handwriting_confusion",
        verified_by="teacher_ahmed"
    )
    assert promoted.id is not None
    assert promoted.key_pattern == "شاهه لڪيء وارو"
    assert promoted.source_batch_id == "b-77"

    # Compile context for Gemini prompt
    context = InstitutionalMemoryService.compile_active_context(db_session, inst.id)
    assert len(context) == 1
    assert "HANDWRITING_CONFUSION" in context[0]
    assert "شاهه لطيف" in context[0]
