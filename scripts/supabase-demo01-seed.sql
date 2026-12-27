-- =============================================================================
-- MODEL PUBLIC SCHOOL (DEMO) — READY-MADE SEED SQL FOR school_id = 'DEMO01'
-- Safe & idempotent: ONLY touches 'DEMO01'. Never modifies EVS ('SCH001').
-- Run once in Supabase Dashboard -> SQL Editor -> New Query -> Run.
--
-- Public Demo Credentials (password hashed with scrypt):
--   Manager : Username/Mobile = 9999900001 | Password = Demo@123
--   Teacher : Username/Mobile = 9999900002 | Password = Demo@123
--   Driver  : Username/Mobile = 9999900004 | Password = Demo@123
--   Parent  : Mobile = 9999900003 | Adm No = ADM101 | DOB = 2015-05-12
-- =============================================================================

-- 1. Register DEMO01 Tenant (if tenants table exists)
INSERT INTO public.tenants (
  school_id, school_name, owner_name, phone, email, city,
  plan, status, trial_starts_at, trial_ends_at, enabled_modules, referral_code, notes
) VALUES (
  'DEMO01',
  'Model Public School (Demo)',
  'Rajesh Verma',
  '9999900001',
  'demo@schoolerp.example',
  'New Delhi',
  'pro',
  'active',
  NOW(),
  '2099-12-31T23:59:59+05:30',
  '{"fees":true,"vanTracking":true,"examsReports":true,"staffPayroll":true,"proAcademics":true}'::jsonb,
  'DEM-MAIN01',
  'Public live interactive demo school - isolated dummy data'
)
ON CONFLICT (school_id) DO NOTHING;

-- 2. Demo Staff Users (scrypt-hashed password: Demo@123)
INSERT INTO public.app_users (
  school_id, record_key, user_id, username, full_name, designation, assigned_class, mobile, status, raw_data
) VALUES
(
  'DEMO01', 'DEMO_MGR01', 'DEMO_MGR01', '9999900001', 'Rajesh Verma', 'Manager', 'All', '9999900001', 'Active',
  '{"User_ID":"DEMO_MGR01","Username":"9999900001","Name":"Rajesh Verma","Designation":"Manager","Assigned_Class":"All","Mobile_number":"9999900001","Email":"manager@demo.school","Status":"Active","Password":"scrypt$ad399ede5a7bee6ee94f2b5c92953dd4$7f451aa5b50b6be746827c49926183aa8706496ff888ca75e8dd8cc8e6ad9409f33fa79254333ecda8f05f0146a030bc5cf6d487895227d1a4cd4cd85f1331b1"}'::jsonb
),
(
  'DEMO01', 'DEMO_TCH01', 'DEMO_TCH01', '9999900002', 'Priya Sharma', 'Teacher', 'Class 5', '9999900002', 'Active',
  '{"User_ID":"DEMO_TCH01","Username":"9999900002","Name":"Priya Sharma","Designation":"Teacher","Assigned_Class":"Class 5","Mobile_number":"9999900002","Email":"teacher@demo.school","Status":"Active","Password":"scrypt$bed4e2913b36332ee02a820bd2525da1$82938c11853cf1b4fe5c7f1cb03dd3a29977a5b2b270fc43f50112b2af93bcf09b5b7a79c9ef557a3039938b017f9fba439f2c321634352537a80f44612e29e3"}'::jsonb
),
(
  'DEMO01', 'DEMO_DRV01', 'DEMO_DRV01', '9999900004', 'Ramesh Kumar', 'Driver', 'Van 1', '9999900004', 'Active',
  '{"User_ID":"DEMO_DRV01","Username":"9999900004","Name":"Ramesh Kumar","Designation":"Driver","Assigned_Class":"Van 1","Mobile_number":"9999900004","Status":"Active","Password":"scrypt$92fb70889fe0297393e2367aa482fbcd$9acd22ba2388e2e111ac6e5df27028a09040d216406b0d2b253ae84231b396b2465cd1c6d152f630d7a0ca2d3b26464b8a89720c4278fe7f1b976d182e70c6c7"}'::jsonb
)
ON CONFLICT (school_id, record_key) DO UPDATE SET
  username = EXCLUDED.username,
  full_name = EXCLUDED.full_name,
  designation = EXCLUDED.designation,
  assigned_class = EXCLUDED.assigned_class,
  mobile = EXCLUDED.mobile,
  status = EXCLUDED.status,
  raw_data = EXCLUDED.raw_data,
  synced_at = now();

-- 3. Demo Fee Structures (fee_master)
INSERT INTO public.fee_master (
  school_id, record_key, class_name, monthly_fee, admission_fee, exam_fee, raw_data
) VALUES
('DEMO01', 'FEE_NUR', 'Nursery', 800, 1500, 300, '{"Class":"Nursery","Monthly_Fee":800,"Admission_Fee":1500,"Exam_Fee":300}'::jsonb),
('DEMO01', 'FEE_LKG', 'LKG', 900, 1500, 300, '{"Class":"LKG","Monthly_Fee":900,"Admission_Fee":1500,"Exam_Fee":300}'::jsonb),
('DEMO01', 'FEE_C1', 'Class 1', 1100, 2000, 400, '{"Class":"Class 1","Monthly_Fee":1100,"Admission_Fee":2000,"Exam_Fee":400}'::jsonb),
('DEMO01', 'FEE_C3', 'Class 3', 1300, 2000, 400, '{"Class":"Class 3","Monthly_Fee":1300,"Admission_Fee":2000,"Exam_Fee":400}'::jsonb),
('DEMO01', 'FEE_C5', 'Class 5', 1500, 2500, 500, '{"Class":"Class 5","Monthly_Fee":1500,"Admission_Fee":2500,"Exam_Fee":500}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 4. Demo Students (8 realistic dummy records — 2 siblings under Parent mobile 9999900003)
INSERT INTO public.students (
  school_id, record_key, student_id, admission_number, roll_number, student_name,
  class_name, father_name, mother_name, parent_mobile, balance_amount,
  session_start_month, village_route, raw_data
) VALUES
('DEMO01', 'D_STU101', 'D_STU101', 'ADM101', '1', 'Aarav Gupta', 'Class 5', 'Amit Gupta', 'Neha Gupta', '9999900003', 1500, 'April', 'Van 1 - Model Town',
 '{"Student_ID":"D_STU101","Admission_No":"ADM101","Roll_No":"1","Student_Name":"Aarav Gupta","Class":"Class 5","Father_Name":"Amit Gupta","Mother_Name":"Neha Gupta","Parent_Mobile":"9999900003","DOB":"2015-05-12","Monthly_Fee":1500,"Balance_Amount":1500,"Village_Route":"Van 1 - Model Town","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU102', 'D_STU102', 'ADM102', '4', 'Ananya Gupta', 'Class 1', 'Amit Gupta', 'Neha Gupta', '9999900003', 0, 'April', 'Van 1 - Model Town',
 '{"Student_ID":"D_STU102","Admission_No":"ADM102","Roll_No":"4","Student_Name":"Ananya Gupta","Class":"Class 1","Father_Name":"Amit Gupta","Mother_Name":"Neha Gupta","Parent_Mobile":"9999900003","DOB":"2018-08-20","Monthly_Fee":1100,"Balance_Amount":0,"Village_Route":"Van 1 - Model Town","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU103', 'D_STU103', 'ADM103', '2', 'Vihaan Singh', 'Class 5', 'Rohit Singh', 'Pooja Singh', '9999900011', 3000, 'April', 'Van 1 - Civil Lines',
 '{"Student_ID":"D_STU103","Admission_No":"ADM103","Roll_No":"2","Student_Name":"Vihaan Singh","Class":"Class 5","Father_Name":"Rohit Singh","Mother_Name":"Pooja Singh","Parent_Mobile":"9999900011","DOB":"2015-02-14","Monthly_Fee":1500,"Balance_Amount":3000,"Village_Route":"Van 1 - Civil Lines","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU104', 'D_STU104', 'ADM104', '3', 'Zoya Khan', 'Class 5', 'Imran Khan', 'Sana Khan', '9999900012', 0, 'April', 'Self',
 '{"Student_ID":"D_STU104","Admission_No":"ADM104","Roll_No":"3","Student_Name":"Zoya Khan","Class":"Class 5","Father_Name":"Imran Khan","Mother_Name":"Sana Khan","Parent_Mobile":"9999900012","DOB":"2015-11-05","Monthly_Fee":1500,"Balance_Amount":0,"Village_Route":"Self","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU105', 'D_STU105', 'ADM105', '1', 'Kabir Mehta', 'Class 3', 'Deepak Mehta', 'Ritu Mehta', '9999900013', 1300, 'April', 'Van 1 - Civil Lines',
 '{"Student_ID":"D_STU105","Admission_No":"ADM105","Roll_No":"1","Student_Name":"Kabir Mehta","Class":"Class 3","Father_Name":"Deepak Mehta","Mother_Name":"Ritu Mehta","Parent_Mobile":"9999900013","DOB":"2017-04-09","Monthly_Fee":1300,"Balance_Amount":1300,"Village_Route":"Van 1 - Civil Lines","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU106', 'D_STU106', 'ADM106', '2', 'Diya Nair', 'Class 3', 'Suresh Nair', 'Meera Nair', '9999900014', 0, 'April', 'Self',
 '{"Student_ID":"D_STU106","Admission_No":"ADM106","Roll_No":"2","Student_Name":"Diya Nair","Class":"Class 3","Father_Name":"Suresh Nair","Mother_Name":"Meera Nair","Parent_Mobile":"9999900014","DOB":"2017-07-18","Monthly_Fee":1300,"Balance_Amount":0,"Village_Route":"Self","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU107', 'D_STU107', 'ADM107', '1', 'Arjun Yadav', 'LKG', 'Manoj Yadav', 'Kavita Yadav', '9999900015', 900, 'April', 'Van 1 - Model Town',
 '{"Student_ID":"D_STU107","Admission_No":"ADM107","Roll_No":"1","Student_Name":"Arjun Yadav","Class":"LKG","Father_Name":"Manoj Yadav","Mother_Name":"Kavita Yadav","Parent_Mobile":"9999900015","DOB":"2020-01-22","Monthly_Fee":900,"Balance_Amount":900,"Village_Route":"Van 1 - Model Town","Status":"Active"}'::jsonb),
('DEMO01', 'D_STU108', 'D_STU108', 'ADM108', '1', 'Myra Joshi', 'Nursery', 'Nitin Joshi', 'Anjali Joshi', '9999900016', 0, 'April', 'Self',
 '{"Student_ID":"D_STU108","Admission_No":"ADM108","Roll_No":"1","Student_Name":"Myra Joshi","Class":"Nursery","Father_Name":"Nitin Joshi","Mother_Name":"Anjali Joshi","Parent_Mobile":"9999900016","DOB":"2021-03-11","Monthly_Fee":800,"Balance_Amount":0,"Village_Route":"Self","Status":"Active"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 5. Demo Fee Receipts (fee_collection)
INSERT INTO public.fee_collection (
  school_id, record_key, receipt_no, student_id, student_name, class_name,
  month_label, amount_paid, payment_date, payment_mode, received_by, raw_data
) VALUES
('DEMO01', 'D_RCPT_101', 'DEMO-1001', 'D_STU101', 'Aarav Gupta', 'Class 5', 'Nov 2026', 1500, '2026-11-05', 'UPI', 'Rajesh Verma',
 '{"Receipt_No":"DEMO-1001","Student_ID":"D_STU101","Student_Name":"Aarav Gupta","Class":"Class 5","Month_Label":"Nov 2026","Amount_Paid":1500,"Payment_Date":"2026-11-05","Payment_Mode":"UPI","Received_By":"Rajesh Verma"}'::jsonb),
('DEMO01', 'D_RCPT_102', 'DEMO-1002', 'D_STU102', 'Ananya Gupta', 'Class 1', 'Dec 2026', 1100, '2026-12-03', 'Cash', 'Rajesh Verma',
 '{"Receipt_No":"DEMO-1002","Student_ID":"D_STU102","Student_Name":"Ananya Gupta","Class":"Class 1","Month_Label":"Dec 2026","Amount_Paid":1100,"Payment_Date":"2026-12-03","Payment_Mode":"Cash","Received_By":"Rajesh Verma"}'::jsonb),
('DEMO01', 'D_RCPT_103', 'DEMO-1003', 'D_STU104', 'Zoya Khan', 'Class 5', 'Dec 2026', 1500, '2026-12-04', 'UPI', 'Rajesh Verma',
 '{"Receipt_No":"DEMO-1003","Student_ID":"D_STU104","Student_Name":"Zoya Khan","Class":"Class 5","Month_Label":"Dec 2026","Amount_Paid":1500,"Payment_Date":"2026-12-04","Payment_Mode":"UPI","Received_By":"Rajesh Verma"}'::jsonb),
('DEMO01', 'D_RCPT_104', 'DEMO-1004', 'D_STU106', 'Diya Nair', 'Class 3', 'Dec 2026', 1300, '2026-12-06', 'Bank', 'Rajesh Verma',
 '{"Receipt_No":"DEMO-1004","Student_ID":"D_STU106","Student_Name":"Diya Nair","Class":"Class 3","Month_Label":"Dec 2026","Amount_Paid":1300,"Payment_Date":"2026-12-06","Payment_Mode":"Bank","Received_By":"Rajesh Verma"}'::jsonb),
('DEMO01', 'D_RCPT_105', 'DEMO-1005', 'D_STU108', 'Myra Joshi', 'Nursery', 'Dec 2026', 800, '2026-12-08', 'Cash', 'Rajesh Verma',
 '{"Receipt_No":"DEMO-1005","Student_ID":"D_STU108","Student_Name":"Myra Joshi","Class":"Nursery","Month_Label":"Dec 2026","Amount_Paid":800,"Payment_Date":"2026-12-08","Payment_Mode":"Cash","Received_By":"Rajesh Verma"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 6. Demo School Notices
INSERT INTO public.notices (
  school_id, record_key, notice_id, notice_date, title, target_audience, message, raw_data
) VALUES
('DEMO01', 'D_NTC_1', 'D_NTC_1', '2026-12-26', 'Parent-Teacher Meeting (PTM)', 'All',
 'सभी अभिभावकों को सूचित किया जाता है कि आगामी शनिवार सुबह 9:00 से 12:30 बजे तक PTM का आयोजन किया जाएगा।',
 '{"Notice_ID":"D_NTC_1","Date":"2026-12-26","Title":"Parent-Teacher Meeting (PTM)","Audience":"All","Message":"सभी अभिभावकों को सूचित किया जाता है कि आगामी शनिवार सुबह 9:00 से 12:30 बजे तक PTM का आयोजन किया जाएगा।"}'::jsonb),
('DEMO01', 'D_NTC_2', 'D_NTC_2', '2026-12-25', 'Winter School Timing Update', 'All',
 'सर्दी के मौसम को देखते हुए विद्यालय का समय सुबह 9:00 बजे से दोपहर 2:30 बजे तक रहेगा।',
 '{"Notice_ID":"D_NTC_2","Date":"2026-12-25","Title":"Winter School Timing Update","Audience":"All","Message":"सर्दी के मौसम को देखते हुए विद्यालय का समय सुबह 9:00 बजे से दोपहर 2:30 बजे तक रहेगा।"}'::jsonb),
('DEMO01', 'D_NTC_3', 'D_NTC_3', '2026-12-20', 'Annual Sports Day Registration', 'Parents',
 'वार्षिक खेल दिवस के लिए छात्र अपनी कक्षा अध्यापिका के पास नाम दर्ज करवा सकते हैं।',
 '{"Notice_ID":"D_NTC_3","Date":"2026-12-20","Title":"Annual Sports Day Registration","Audience":"Parents","Message":"वार्षिक खेल दिवस के लिए छात्र अपनी कक्षा अध्यापिका के पास नाम दर्ज करवा सकते हैं।"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;
