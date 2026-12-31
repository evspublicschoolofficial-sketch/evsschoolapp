-- =============================================================================
-- MODEL PUBLIC SCHOOL (DEMO) — CLEAN DEMO TIMETABLE & ACADEMICS CONFIG
-- Strictly targets school_id = 'DEMO01'. NEVER touches E.V.S. ('SCH001').
-- Uses ONLY Demo staff: Rajesh Verma, Priya Sharma, Sandeep Yadav.
-- Clears any old leaked teacher proposals/assignments & timetable entries.
-- Run in Supabase Dashboard -> SQL Editor -> Run.
-- =============================================================================

INSERT INTO public.app_module_records (school_id, module_key, record_key, raw_data, synced_at)
VALUES (
  'DEMO01',
  'academics_config',
  'default',
  jsonb_build_object(
    'activeSessionId', '2026-27',
    'sessions', jsonb_build_array(
      jsonb_build_object('id', '2025-26', 'name', 'Session 2025-26', 'startDate', '2025-04-01', 'endDate', '2026-03-31', 'isActive', false),
      jsonb_build_object('id', '2026-27', 'name', 'Session 2026-27', 'startDate', '2026-04-01', 'endDate', '2027-03-31', 'isActive', true)
    ),
    'subjects', jsonb_build_array(
      jsonb_build_object('id', 'sub_hindi', 'name', 'Hindi', 'code', 'HIN', 'colorHex', '#e11d48'),
      jsonb_build_object('id', 'sub_english', 'name', 'English', 'code', 'ENG', 'colorHex', '#2563eb'),
      jsonb_build_object('id', 'sub_math', 'name', 'Mathematics', 'code', 'MATH', 'colorHex', '#7c3aed'),
      jsonb_build_object('id', 'sub_evs', 'name', 'EVS', 'code', 'EVS', 'colorHex', '#0d9488'),
      jsonb_build_object('id', 'sub_science', 'name', 'Science', 'code', 'SCI', 'colorHex', '#059669'),
      jsonb_build_object('id', 'sub_sst', 'name', 'Social Science (SST)', 'code', 'SST', 'colorHex', '#0284c7'),
      jsonb_build_object('id', 'sub_computer', 'name', 'Computer', 'code', 'CMP', 'colorHex', '#4f46e5'),
      jsonb_build_object('id', 'sub_gk', 'name', 'GK / Moral Education', 'code', 'GK', 'colorHex', '#d97706'),
      jsonb_build_object('id', 'sub_art', 'name', 'Drawing / Art', 'code', 'ART', 'isElective', true, 'colorHex', '#db2777'),
      jsonb_build_object('id', 'sub_pe', 'name', 'PT & Conversation', 'code', 'PT', 'isElective', true, 'colorHex', '#16a34a')
    ),
    'periodSets', jsonb_build_array(
      jsonb_build_object(
        'id', 'pset_morning',
        'name', 'Morning Regular Shift (08:00 AM – 01:45 PM)',
        'assignedClassKeys', jsonb_build_array('ALL'),
        'slots', jsonb_build_array(
          jsonb_build_object('id', 'p1', 'periodNumber', 1, 'label', 'Period 1', 'startTime', '08:00', 'endTime', '08:40'),
          jsonb_build_object('id', 'p2', 'periodNumber', 2, 'label', 'Period 2', 'startTime', '08:40', 'endTime', '09:20'),
          jsonb_build_object('id', 'p3', 'periodNumber', 3, 'label', 'Period 3', 'startTime', '09:20', 'endTime', '10:00'),
          jsonb_build_object('id', 'p4', 'periodNumber', 4, 'label', 'Period 4', 'startTime', '10:00', 'endTime', '10:40'),
          jsonb_build_object('id', 'lunch', 'periodNumber', 0, 'label', 'Lunch Break', 'startTime', '10:40', 'endTime', '11:05', 'isBreak', true),
          jsonb_build_object('id', 'p5', 'periodNumber', 5, 'label', 'Period 5', 'startTime', '11:05', 'endTime', '11:45'),
          jsonb_build_object('id', 'p6', 'periodNumber', 6, 'label', 'Period 6', 'startTime', '11:45', 'endTime', '12:25')
        )
      )
    ),
    'sections', jsonb_build_array(
      jsonb_build_object(
        'id', 'C1::A', 'classKey', 'C1', 'sectionName', 'A', 'roomNumber', 'Room 1',
        'classTeacherId', 'DEMO_TCH01', 'classTeacherName', 'Priya Sharma',
        'subjectIds', jsonb_build_array('sub_hindi', 'sub_english', 'sub_math', 'sub_evs', 'sub_gk', 'sub_art'),
        'subjectTeachers', jsonb_build_object('sub_hindi', 'DEMO_TCH01', 'sub_english', 'DEMO_MGR01', 'sub_math', 'DEMO_CLK01', 'sub_evs', 'DEMO_TCH01', 'sub_gk', 'DEMO_CLK01', 'sub_art', 'DEMO_TCH01')
      ),
      jsonb_build_object(
        'id', 'C3::A', 'classKey', 'C3', 'sectionName', 'A', 'roomNumber', 'Room 2',
        'classTeacherId', 'DEMO_CLK01', 'classTeacherName', 'Sandeep Yadav',
        'subjectIds', jsonb_build_array('sub_hindi', 'sub_english', 'sub_math', 'sub_evs', 'sub_gk', 'sub_pe'),
        'subjectTeachers', jsonb_build_object('sub_hindi', 'DEMO_CLK01', 'sub_english', 'DEMO_TCH01', 'sub_math', 'DEMO_MGR01', 'sub_evs', 'DEMO_CLK01', 'sub_gk', 'DEMO_MGR01', 'sub_pe', 'DEMO_TCH01')
      ),
      jsonb_build_object(
        'id', 'C5::A', 'classKey', 'C5', 'sectionName', 'A', 'roomNumber', 'Room 3',
        'classTeacherId', 'DEMO_TCH01', 'classTeacherName', 'Priya Sharma',
        'subjectIds', jsonb_build_array('sub_hindi', 'sub_english', 'sub_math', 'sub_science', 'sub_sst', 'sub_computer'),
        'subjectTeachers', jsonb_build_object('sub_hindi', 'DEMO_TCH01', 'sub_english', 'DEMO_MGR01', 'sub_math', 'DEMO_TCH01', 'sub_science', 'DEMO_CLK01', 'sub_sst', 'DEMO_MGR01', 'sub_computer', 'DEMO_CLK01')
      )
    ),
    'timetable', (
      SELECT jsonb_agg(entry)
      FROM (
        -- Class 5 timetable (Mon-Sat, Periods 1-6)
        SELECT jsonb_build_object(
          'id', '2026-27::C5::A::' || d.day || '::' || p.pid,
          'sessionId', '2026-27',
          'classKey', 'C5',
          'sectionName', 'A',
          'day', d.day,
          'periodId', p.pid,
          'subjectId', p.sub_id,
          'subjectName', p.sub_name,
          'teacherId', p.tid,
          'teacherName', p.tname,
          'roomNumber', 'Room 3'
        ) AS entry
        FROM (VALUES ('Monday'), ('Tuesday'), ('Wednesday'), ('Thursday'), ('Friday'), ('Saturday')) AS d(day)
        CROSS JOIN (VALUES
          ('p1', 'sub_math', 'Mathematics', 'DEMO_TCH01', 'Priya Sharma'),
          ('p2', 'sub_english', 'English', 'DEMO_MGR01', 'Rajesh Verma'),
          ('p3', 'sub_science', 'Science', 'DEMO_CLK01', 'Sandeep Yadav'),
          ('p4', 'sub_hindi', 'Hindi', 'DEMO_TCH01', 'Priya Sharma'),
          ('p5', 'sub_sst', 'Social Science (SST)', 'DEMO_MGR01', 'Rajesh Verma'),
          ('p6', 'sub_computer', 'Computer', 'DEMO_CLK01', 'Sandeep Yadav')
        ) AS p(pid, sub_id, sub_name, tid, tname)

        UNION ALL

        -- Class 3 timetable (Mon-Sat, Periods 1-6 — zero teacher clash with Class 5)
        SELECT jsonb_build_object(
          'id', '2026-27::C3::A::' || d.day || '::' || p.pid,
          'sessionId', '2026-27',
          'classKey', 'C3',
          'sectionName', 'A',
          'day', d.day,
          'periodId', p.pid,
          'subjectId', p.sub_id,
          'subjectName', p.sub_name,
          'teacherId', p.tid,
          'teacherName', p.tname,
          'roomNumber', 'Room 2'
        ) AS entry
        FROM (VALUES ('Monday'), ('Tuesday'), ('Wednesday'), ('Thursday'), ('Friday'), ('Saturday')) AS d(day)
        CROSS JOIN (VALUES
          ('p1', 'sub_evs', 'EVS', 'DEMO_CLK01', 'Sandeep Yadav'),
          ('p2', 'sub_hindi', 'Hindi', 'DEMO_TCH01', 'Priya Sharma'),
          ('p3', 'sub_math', 'Mathematics', 'DEMO_MGR01', 'Rajesh Verma'),
          ('p4', 'sub_gk', 'GK / Moral Education', 'DEMO_CLK01', 'Sandeep Yadav'),
          ('p5', 'sub_english', 'English', 'DEMO_TCH01', 'Priya Sharma'),
          ('p6', 'sub_pe', 'PT & Conversation', 'DEMO_MGR01', 'Rajesh Verma')
        ) AS p(pid, sub_id, sub_name, tid, tname)

        UNION ALL

        -- Class 1 timetable (Mon-Sat, Periods 1-6 — zero teacher clash with Class 3 & 5)
        SELECT jsonb_build_object(
          'id', '2026-27::C1::A::' || d.day || '::' || p.pid,
          'sessionId', '2026-27',
          'classKey', 'C1',
          'sectionName', 'A',
          'day', d.day,
          'periodId', p.pid,
          'subjectId', p.sub_id,
          'subjectName', p.sub_name,
          'teacherId', p.tid,
          'teacherName', p.tname,
          'roomNumber', 'Room 1'
        ) AS entry
        FROM (VALUES ('Monday'), ('Tuesday'), ('Wednesday'), ('Thursday'), ('Friday'), ('Saturday')) AS d(day)
        CROSS JOIN (VALUES
          ('p1', 'sub_english', 'English', 'DEMO_MGR01', 'Rajesh Verma'),
          ('p2', 'sub_math', 'Mathematics', 'DEMO_CLK01', 'Sandeep Yadav'),
          ('p3', 'sub_hindi', 'Hindi', 'DEMO_TCH01', 'Priya Sharma'),
          ('p4', 'sub_evs', 'EVS', 'DEMO_MGR01', 'Rajesh Verma'),
          ('p5', 'sub_gk', 'GK / Moral Education', 'DEMO_CLK01', 'Sandeep Yadav'),
          ('p6', 'sub_art', 'Drawing / Art', 'DEMO_TCH01', 'Priya Sharma')
        ) AS p(pid, sub_id, sub_name, tid, tname)
      ) t
    ),
    'substitutions', '[]'::jsonb,
    'studentOverrides', '{}'::jsonb,
    'promotionLogs', '[]'::jsonb,
    'teacherProposals', '[]'::jsonb,
    'teacherAssignments', jsonb_build_array(
      jsonb_build_object(
        'id', 'DEMO_TASK_1',
        'sessionId', '2026-27',
        'title', 'Upload Half-Yearly Maths Marks',
        'description', 'Enter Class 5 Maths half-yearly marks before Saturday.',
        'category', 'marks',
        'priority', 'normal',
        'dueDate', '2027-01-10',
        'dueLabel', '10 Jan 2027',
        'targetTeacherIds', jsonb_build_array('DEMO_TCH01'),
        'createdBy', 'Rajesh Verma',
        'createdAt', now()::text,
        'isClosed', false,
        'submissions', jsonb_build_object(
          'demo_tch01', jsonb_build_object(
            'teacherId', 'DEMO_TCH01',
            'teacherName', 'Priya Sharma',
            'status', 'assigned',
            'note', ''
          )
        )
      )
    ),
    'updatedAt', now()::text,
    'updatedBy', 'DEMO01 Seed Reset'
  ),
  now()
)
ON CONFLICT (school_id, module_key, record_key) DO UPDATE SET
  raw_data = EXCLUDED.raw_data,
  synced_at = EXCLUDED.synced_at;
