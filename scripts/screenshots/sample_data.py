"""Made-up sample data for README screenshots. No real department, place, person or patient."""

U_BC = "11111111-1111-4111-8111-111111111111"
U_DEP = "22222222-2222-4222-8222-222222222222"
U_CREW = "33333333-3333-4333-8333-333333333333"
U_BC2 = "44444444-4444-4444-8444-444444444444"

A = "aaaaaaaa-0000-4000-8000-000000000001"  # published, rich
B = "aaaaaaaa-0000-4000-8000-000000000002"  # published
C = "aaaaaaaa-0000-4000-8000-000000000003"  # published
D = "aaaaaaaa-0000-4000-8000-000000000004"  # draft (editor)
E = "aaaaaaaa-0000-4000-8000-000000000005"  # submitted

REF1 = "bbbbbbbb-0000-4000-8000-000000000001"
REF2 = "bbbbbbbb-0000-4000-8000-000000000002"
P1 = "cccccccc-0000-4000-8000-000000000001"
P2 = "cccccccc-0000-4000-8000-000000000002"
P3 = "cccccccc-0000-4000-8000-000000000003"

SETTINGS = {
    "id": 1,
    "name": "Your Department",
    "timezone": "America/New_York",
    "accent_color": "#F2A93B",
    "logo_path": None,
    "header_photo_path": None,
    "role_titles": {"bc": "Battalion Chief", "deputy": "Deputy Fire Chief", "crew": "Crew", "admin": "Admin"},
    "headings": [
        {"key": "overview", "title": "Incident overview and context"},
        {"key": "conditions", "title": "Conditions and information available"},
        {"key": "actions", "title": "Actions taken"},
        {"key": "outcomes", "title": "Outcomes"},
        {"key": "timeline", "title": "Event timeline"},
        {"key": "lessons", "title": "BC observations and lessons"},
        {"key": "training", "title": "Interpretation and training"},
        {"key": "resources", "title": "Supporting resources"},
    ],
    "questions": [
        {"id": "q1", "heading": "overview", "text": "What was the incident, and what was dispatched?"},
        {"id": "q2", "heading": "overview", "text": "Why is this incident worth reviewing with crews?"},
        {"id": "q3", "heading": "conditions", "text": "What did the first-arriving units find?"},
        {"id": "q4", "heading": "conditions", "text": "What information was available early, and what was missing or wrong?"},
        {"id": "q5", "heading": "actions", "text": "What were the key actions and decisions, and who made them?"},
        {"id": "q6", "heading": "actions", "text": "How was command established, and was it transferred?"},
        {"id": "q7", "heading": "actions", "text": "What additional resources were requested, and when did they arrive?"},
        {"id": "q8", "heading": "outcomes", "text": "What was the outcome of the incident? Do not include patient or medical details."},
        {"id": "q9", "heading": "lessons", "text": "What went well that crews should keep doing?"},
        {"id": "q10", "heading": "lessons", "text": "What would you change next time?"},
    ],
    "incident_types": ["Structure fire", "Vehicle fire", "Wildland fire", "Hazmat", "Technical rescue", "MCI", "Other"],
    "cad_mapping": {"time": "Time", "unit": "Unit", "status": "Status", "event_type": "Event"},
    "sign_in": {"microsoft": True, "google": False},
    "ai_provider": "anthropic",
    "demo_mode": False,
    "updated_at": "2026-12-01T15:00:00Z",
    "updated_by": U_BC,
}

MEMBERS = [
    {"user_id": U_BC, "email": "bc1@yourdepartment.example", "display_name": "Battalion Chief 1", "role": "bc", "is_admin": True, "active": True, "is_demo": False},
    {"user_id": U_BC2, "email": "bc2@yourdepartment.example", "display_name": "Battalion Chief 2", "role": "bc", "is_admin": False, "active": True, "is_demo": False},
    {"user_id": U_DEP, "email": "deputy@yourdepartment.example", "display_name": "Deputy Chief", "role": "deputy", "is_admin": True, "active": True, "is_demo": False},
    {"user_id": U_CREW, "email": "engine1@yourdepartment.example", "display_name": "Engine 1 Captain", "role": "crew", "is_admin": False, "active": True, "is_demo": False},
]


def inc(id, title, summary, number, itype, on, units, lesson, status, by=U_BC, answers=None, published="2026-11-02T14:00:00Z"):
    return {
        "id": id, "title": title, "summary_line": summary, "incident_number": number, "incident_type": itype,
        "occurred_on": on, "units": units, "answers": answers or {}, "key_lesson": lesson, "cover_photo_id": None,
        "no_phi_confirmed": status != "draft", "status": status, "created_by": by,
        "content_updated_at": "2026-11-01T12:00:00Z", "screened_at": None if status == "draft" else "2026-11-01T12:05:00Z",
        "submitted_at": None if status == "draft" else "2026-11-01T12:10:00Z", "return_comment": None,
        "approved_by": U_DEP if status == "published" else None, "approved_at": published if status == "published" else None,
        "published_at": published if status == "published" else None, "archived_at": None,
        "created_at": "2026-10-20T12:00:00Z", "updated_at": "2026-11-01T12:10:00Z",
    }


INCIDENTS = [
    inc(A, "Two-story house fire with a delayed water supply",
        "Interior attack began on tank water; the nearest hydrant was out of sight around a curve.",
        "26-0104512", "Structure fire", "2026-10-14", "E1, E4, T2, R1, BC1",
        "Confirm a continuous water supply before committing a crew to an interior attack when the hydrant is out of sight.",
        "published", published="2026-11-02T14:00:00Z"),
    inc(B, "Vehicle fire on the second level of a parking garage",
        "Low ceiling height kept the engine outside; crews stretched from the standpipe on level two.",
        "26-0098230", "Vehicle fire", "2026-09-02", "E3, T2, BC1",
        "Know which garages in your area have standpipes, and pre-plan the stretch from the nearest connection.",
        "published", by=U_BC2, published="2026-09-20T16:30:00Z"),
    inc(C, "Brush fire along a rail corridor",
        "Access gates were locked and the fire crossed onto the railroad right-of-way.",
        "26-0091077", "Wildland fire", "2026-08-21", "BR5, E5, E2, BC2",
        "Request the railroad's emergency number early and confirm train traffic is stopped before crews work on the tracks.",
        "published", by=U_BC2, published="2026-09-05T13:15:00Z"),
    inc(D, "Commercial kitchen fire with extension into the hood duct",
        "Fire extended from the cooking surface into the exhaust duct and up to the roof.",
        "26-0110345", "Structure fire", "2026-11-28", "E2, E1, T2, BC1",
        None, "draft",
        answers={
            "q1": "Commercial kitchen fire at a single-story restaurant. Dispatched E2, E1, T2 and BC1 on a commercial fire assignment.",
            "q2": "Duct fires are uncommon for us, and the fire was in the duct well before anyone saw it on the roof.",
            "q3": "Light smoke from the kitchen. Employees had used a portable extinguisher and the hood suppression system had discharged.",
            "q5": "E2 crew checked the duct from inside while T2 went to the roof and found fire at the exhaust fan.",
            "q8": "Fire was held to the duct and the roof fan. One employee was transported to the hospital for evaluation.",
        }),
    inc(E, "Fuel spill at a fueling station canopy",
        "About 40 gallons of gasoline released when a dispenser was struck by a vehicle.",
        "26-0108811", "Hazmat", "2026-11-19", "E6, HM1, BC2",
        "Shut off the emergency fuel stop and control ignition sources before working inside the vapor area.",
        "submitted"),
]

SECTIONS = [
    {"incident_id": A, "heading_key": "overview", "source": "bc", "body":
     "A two-story single-family house with fire showing from the second floor at about 2:15 a.m. "
     "E1, E4, T2, R1 and BC1 were dispatched on a residential fire assignment.\n\n"
     "This review covers the first ten minutes, when the attack line was supplied by tank water only."},
    {"incident_id": A, "heading_key": "conditions", "source": "ai", "body":
     "E1 arrived to heavy smoke from the second floor on the A and B sides, with fire visible in one bedroom window. "
     "The nearest hydrant was about 600 feet back, out of sight around a curve, and was not marked on the map in E1's cab.\n\n"
     "- The occupants were reported out by a neighbor.\n- Wind was light from the west."},
    {"incident_id": A, "heading_key": "actions", "source": "ai", "body":
     "E1's officer took command and committed a crew to an interior attack on the second floor using tank water. "
     "E4 was assigned water supply and laid a supply line from the hydrant, reaching E1 a few minutes after the attack began. "
     "T2 performed a primary search of the second floor and horizontal ventilation once the line was charged. "
     "BC1 arrived and assumed command from E1."},
    {"incident_id": A, "heading_key": "outcomes", "source": "bc", "body":
     "The fire was held to the bedroom of origin and the hallway. The attack crew reported that the tank was nearly empty "
     "when the supply line was charged. No firefighter injuries."},
    {"incident_id": A, "heading_key": "lessons", "source": "bc", "body":
     "- Good: the second-due engine went straight to the hydrant without being asked twice.\n"
     "- Change: when the hydrant is out of sight, confirm water supply on the radio before the crew enters, "
     "or start a supply line from the first engine."},
    {"incident_id": B, "heading_key": "overview", "source": "bc", "body":
     "A passenger vehicle on fire on the second level of an open parking garage. The ceiling height kept apparatus at street level."},
    {"incident_id": B, "heading_key": "actions", "source": "bc", "body":
     "E3 stretched a high-rise pack from the standpipe connection in the level-two stairwell. T2 checked the levels above for extension."},
    {"incident_id": E, "heading_key": "overview", "source": "bc", "body":
     "A vehicle struck a fuel dispenser under the canopy, releasing about 40 gallons of gasoline. E6, HM1 and BC2 responded."},
    {"incident_id": E, "heading_key": "actions", "source": "ai", "body":
     "E6 used the emergency fuel stop, set up upwind and established an isolation zone. HM1 diked the storm drain and absorbed the product."},
    {"incident_id": E, "heading_key": "lessons", "source": "bc", "body":
     "- Good: the storm drain was protected within minutes.\n- Change: confirm the emergency fuel stop location during pre-incident planning."},
    {"incident_id": C, "heading_key": "overview", "source": "bc", "body":
     "A brush fire about two acres in size that spread from a field onto the railroad right-of-way."},
]

TIMELINE = [
    {"id": "t1", "incident_id": A, "source": "cad", "time_kind": "exact", "event_time": "2026-10-14T02:14:05", "unit": "E1", "event_type": "Dispatched", "description": None, "needs_review": False},
    {"id": "t2", "incident_id": A, "source": "cad", "time_kind": "exact", "event_time": "2026-10-14T02:19:41", "unit": "E1", "event_type": "On scene", "description": None, "needs_review": False},
    {"id": "t3", "incident_id": A, "source": "bc", "time_kind": "exact", "event_time": "2026-10-14T02:20:10", "unit": "E1", "event_type": "Command", "description": "E1 officer establishes command", "needs_review": False},
    {"id": "t4", "incident_id": A, "source": "cad", "time_kind": "exact", "event_time": "2026-10-14T02:21:02", "unit": "E4", "event_type": "On scene", "description": None, "needs_review": False},
    {"id": "t5", "incident_id": A, "source": "bc", "time_kind": "estimate", "event_time": "2026-10-14T02:22:00", "unit": "E1", "event_type": "Interior attack", "description": "Crew enters on tank water", "needs_review": False},
    {"id": "t6", "incident_id": A, "source": "bc", "time_kind": "estimate", "event_time": "2026-10-14T02:26:00", "unit": "E4", "event_type": "Water supply", "description": "Supply line charged to E1", "needs_review": False},
    {"id": "t7", "incident_id": A, "source": "cad", "time_kind": "exact", "event_time": "2026-10-14T02:27:33", "unit": "BC1", "event_type": "On scene", "description": "BC1 assumes command", "needs_review": False},
    {"id": "t8", "incident_id": A, "source": "bc", "time_kind": "unknown", "event_time": None, "unit": "T2", "event_type": "Primary search", "description": "Second floor primary search complete", "needs_review": False},
    {"id": "t13", "incident_id": E, "source": "cad", "time_kind": "exact", "event_time": "2026-11-19T15:02:18", "unit": "E6", "event_type": "Dispatched", "description": None, "needs_review": False},
    {"id": "t14", "incident_id": E, "source": "cad", "time_kind": "exact", "event_time": "2026-11-19T15:07:40", "unit": "E6", "event_type": "On scene", "description": None, "needs_review": False},
    {"id": "t15", "incident_id": E, "source": "bc", "time_kind": "estimate", "event_time": "2026-11-19T15:09:00", "unit": "E6", "event_type": "Fuel stop", "description": "Emergency fuel stop activated", "needs_review": False},
    {"id": "t16", "incident_id": E, "source": "cad", "time_kind": "exact", "event_time": "2026-11-19T15:21:12", "unit": "HM1", "event_type": "On scene", "description": None, "needs_review": False},
    {"id": "t9", "incident_id": D, "source": "cad", "time_kind": "exact", "event_time": "2026-11-28T18:42:10", "unit": "E2", "event_type": "Dispatched", "description": None, "needs_review": False},
    {"id": "t10", "incident_id": D, "source": "cad", "time_kind": "exact", "event_time": "2026-11-28T18:47:55", "unit": "E2", "event_type": "On scene", "description": None, "needs_review": False},
    {"id": "t11", "incident_id": D, "source": "bc", "time_kind": "estimate", "event_time": "2026-11-28T18:53:00", "unit": "T2", "event_type": "Roof", "description": "Fire found at the exhaust fan", "needs_review": False},
    {"id": "t12", "incident_id": D, "source": "bc", "time_kind": "unknown", "event_time": None, "unit": "E2", "event_type": "Duct", "description": "Duct opened at the second access panel", "needs_review": True},
]

INTERPRETATIONS = [
    {"id": "i1", "incident_id": A, "status": "accepted", "from_ai": True,
     "body": "The data suggests the attack crew was committed before a continuous water supply was confirmed. "
             "Because the hydrant was out of sight and unmarked, the first engine had no quick way to judge how long the supply would take.",
     "evidence": "Interior attack about 02:22 (BC estimate); supply line charged about 02:26 (BC estimate); attack crew reported a nearly empty tank."},
    {"id": "i2", "incident_id": A, "status": "rejected", "from_ai": True, "body": "Rejected draft.", "evidence": None},
]

REFERENCE_DOCS = [
    {"id": REF1, "title": "Sample SOG 3.1 — Water Supply", "publisher": "Your Department", "edition": "Sample, 2026", "ref_type": "policy", "source_url": None, "archived_at": None, "created_at": "2026-10-01T12:00:00Z"},
    {"id": REF2, "title": "Sample SOG 5.4 — Working Near Railroads", "publisher": "Your Department", "edition": "Sample, 2026", "ref_type": "policy", "source_url": None, "archived_at": None, "created_at": "2026-10-01T12:00:00Z"},
]

PASSAGES = [
    {"id": P1, "reference_id": REF1, "locator": "Section 3.1.2",
     "content": "The first-arriving engine company officer shall confirm a continuous water supply, or a plan and time to establish one, before committing a crew to an interior attack."},
    {"id": P2, "reference_id": REF1, "locator": "Section 3.1.4",
     "content": "When the nearest hydrant is not visible from the incident, the first-arriving engine should consider laying its own supply line."},
    {"id": P3, "reference_id": REF2, "locator": "Section 5.4.1",
     "content": "Before any member works on or near the tracks, the incident commander shall confirm with the railroad that train traffic has stopped."},
]

TRAINING = [
    {"id": "s1", "incident_id": A, "status": "accepted", "from_ai": True, "validated": True,
     "title": "Out-of-sight hydrant drill",
     "body": "Run a company drill where the hydrant is around a corner from the fire building. The first engine decides between "
             "laying in and waiting for the second engine, and the officer states the water supply plan on the radio before entry.",
     "observation": "The interior attack began on tank water while the supply line was still being laid.",
     "passage_id": P1, "reference_id": REF1, "locator": "Section 3.1.2",
     "quote": "The first-arriving engine company officer shall confirm a continuous water supply, or a plan and time to establish one, before committing a crew to an interior attack."},
]

PHOTOS = []
FLAGS = [
    {"id": "f1", "incident_id": D, "location": "Answer: What was the outcome of the incident? Do not include patient or medical details.",
     "excerpt": "transported to the hospital for evaluation", "reason": "Describes patient transport. Leave out where and how patients went.",
     "status": "open", "resolution_note": None, "raised_by_system": True, "created_at": "2026-12-01T15:00:00Z"},
]
MISSING = [
    {"id": "m1", "incident_id": D, "heading_key": "actions", "question": "When was the roof fan shut down, and by which unit?", "answer": None, "status": "open"},
]
INVITES = [{"email": "newmember@yourdepartment.example", "role": "crew", "is_admin": False, "created_at": "2026-12-01T12:00:00Z", "invited_by": U_BC}]

DB = {
    "department_settings": [SETTINGS],
    "members": MEMBERS,
    "incidents": INCIDENTS,
    "sections": SECTIONS,
    "timeline_events": TIMELINE,
    "interpretations": INTERPRETATIONS,
    "training_suggestions": TRAINING,
    "reference_docs": REFERENCE_DOCS,
    "reference_passages": PASSAGES,
    "photos": PHOTOS,
    "flags": FLAGS,
    "missing_items": MISSING,
    "invites": INVITES,
    "audit_log": [],
    "reads": [],
}


def library_rows():
    rows = []
    for i in INCIDENTS:
        if i["status"] != "published":
            continue
        rows.append({
            "id": i["id"], "title": i["title"], "summary_line": i["summary_line"], "incident_number": i["incident_number"],
            "incident_type": i["incident_type"], "occurred_on": i["occurred_on"], "units": i["units"],
            "published_at": i["published_at"], "cover_photo_id": None, "photo_count": 0,
            "drill_count": sum(1 for t in TRAINING if t["incident_id"] == i["id"] and t["status"] == "accepted"),
            "key_lesson": i["key_lesson"], "is_read": i["id"] != B,
        })
    rows.sort(key=lambda r: r["published_at"], reverse=True)
    return rows
