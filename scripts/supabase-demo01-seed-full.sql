-- =============================================================================
-- MODEL PUBLIC SCHOOL (DEMO) — COMPLETE FULL-APP SEED SQL FOR school_id = 'DEMO01'
-- Safe & idempotent: ONLY touches 'DEMO01'. NEVER modifies E.V.S. ('SCH001').
-- Lightweight: total ~25 KB in Supabase (completely safe on 500 MB free tier).
-- Run AFTER supabase-demo01-seed.sql in Supabase Dashboard -> SQL Editor -> Run.
-- =============================================================================

-- 0. Allow all 4 plans ('trial','simple','pro','super' + legacy 'free') on tenants table
ALTER TABLE public.tenants DROP CONSTRAINT IF EXISTS tenants_plan_check;
ALTER TABLE public.tenants
  ADD CONSTRAINT tenants_plan_check CHECK (plan IN ('trial', 'free', 'simple', 'pro', 'super'));

-- 0b. Upgrade DEMO01 Tenant to SUPER mode with all 9 module packages ON
UPDATE public.tenants
SET
  plan = 'super',
  status = 'active',
  trial_ends_at = '2099-12-31T23:59:59+05:30',
  enabled_modules = '{"fees":true,"vanTracking":true,"examsReports":true,"staffPayroll":true,"proAcademics":true,"certificates":true,"staffHandover":true,"reviewsPosters":true,"sheetSync":true}'::jsonb,
  notes = 'Public live interactive demo school (Super mode) - isolated dummy data'
WHERE school_id = 'DEMO01';

-- 1. Extra Demo Staff (Clerk + Exited Teacher to showcase Staff Exit & Handover Rule)
INSERT INTO public.app_users (
  school_id, record_key, user_id, username, full_name, designation, assigned_class, mobile, status, raw_data
) VALUES
(
  'DEMO01', 'DEMO_CLK01', 'DEMO_CLK01', '9999900005', 'Sandeep Yadav', 'Clerk', 'Office', '9999900005', 'Active',
  '{"User_ID":"DEMO_CLK01","Username":"9999900005","Name":"Sandeep Yadav","Designation":"Clerk","Assigned_Class":"Office","Mobile_number":"9999900005","Email":"clerk@demo.school","Status":"Active"}'::jsonb
),
(
  'DEMO01', 'DEMO_TCH02', 'DEMO_TCH02', '9999900006', 'Neha Tiwari', 'Teacher', 'Class 3', '9999900006', 'Inactive',
  '{"User_ID":"DEMO_TCH02","Username":"9999900006","Name":"Neha Tiwari","Designation":"Teacher","Assigned_Class":"Class 3","Mobile_number":"9999900006","Email":"neha.demo@demo.school","Status":"Inactive"}'::jsonb
)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 2. Extra Demo Students (1 TC-issued student so Live Usage Counter shows TC excluded + 1 active)
INSERT INTO public.students (
  school_id, record_key, student_id, admission_number, roll_number, student_name,
  class_name, father_name, mother_name, parent_mobile, balance_amount,
  session_start_month, village_route, raw_data
) VALUES
('DEMO01', 'D_STU109', 'D_STU109', 'ADM109', '5', 'Rohan Sharma', 'Class 5', 'Mukesh Sharma', 'Sunita Sharma', '9999900017', 0, 'April', 'Self',
 '{"Student_ID":"D_STU109","Admission_No":"ADM109","Roll_No":"5","Student_Name":"Rohan Sharma","Class":"Class 5","Father_Name":"Mukesh Sharma","Mother_Name":"Sunita Sharma","Parent_Mobile":"9999900017","DOB":"2015-09-10","Monthly_Fee":1500,"Balance_Amount":0,"Village_Route":"Self","Status":"TC Issued","TC_Issued":true}'::jsonb),
('DEMO01', 'D_STU110', 'D_STU110', 'ADM110', '2', 'Ishaan Verma', 'Class 1', 'Sanjay Verma', 'Pooja Verma', '9999900018', 1100, 'April', 'Van 1 - Model Town',
 '{"Student_ID":"D_STU110","Admission_No":"ADM110","Roll_No":"2","Student_Name":"Ishaan Verma","Class":"Class 1","Father_Name":"Sanjay Verma","Mother_Name":"Pooja Verma","Parent_Mobile":"9999900018","DOB":"2018-06-02","Monthly_Fee":1100,"Balance_Amount":1100,"Village_Route":"Van 1 - Model Town","Status":"Active"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 3. Classes
INSERT INTO public.classes (school_id, record_key, class_name, section, raw_data) VALUES
('DEMO01', 'CLS_NUR', 'Nursery', 'A', '{"Class":"Nursery","Section":"A"}'::jsonb),
('DEMO01', 'CLS_LKG', 'LKG', 'A', '{"Class":"LKG","Section":"A"}'::jsonb),
('DEMO01', 'CLS_C1', 'Class 1', 'A', '{"Class":"Class 1","Section":"A"}'::jsonb),
('DEMO01', 'CLS_C3', 'Class 3', 'A', '{"Class":"Class 3","Section":"A"}'::jsonb),
('DEMO01', 'CLS_C5', 'Class 5', 'A', '{"Class":"Class 5","Section":"A"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 4. Homework (5 realistic entries)
INSERT INTO public.homework (
  school_id, record_key, homework_id, hw_date, class_name, subject, teacher, detail, raw_data
) VALUES
('DEMO01', 'D_HW_1', 'D_HW_1', CURRENT_DATE::text, 'Class 5', 'Maths', 'Priya Sharma', 'Exercise 4.2 — Questions 1 to 8 solve in fair notebook.',
 jsonb_build_object('Homework_ID','D_HW_1','Date',CURRENT_DATE::text,'Class','Class 5','Subject','Maths','Teacher','Priya Sharma','Detail','Exercise 4.2 — Questions 1 to 8 solve in fair notebook.')),
('DEMO01', 'D_HW_2', 'D_HW_2', CURRENT_DATE::text, 'Class 5', 'Hindi', 'Priya Sharma', 'पाठ 7 के प्रश्न-उत्तर याद करें और 1 पेज सुलेख लिखें।',
 jsonb_build_object('Homework_ID','D_HW_2','Date',CURRENT_DATE::text,'Class','Class 5','Subject','Hindi','Teacher','Priya Sharma','Detail','पाठ 7 के प्रश्न-उत्तर याद करें और 1 पेज सुलेख लिखें।')),
('DEMO01', 'D_HW_3', 'D_HW_3', (CURRENT_DATE - 1)::text, 'Class 3', 'English', 'Priya Sharma', 'Read Chapter 5 aloud and write 10 difficult words with meanings.',
 jsonb_build_object('Homework_ID','D_HW_3','Date',(CURRENT_DATE - 1)::text,'Class','Class 3','Subject','English','Teacher','Priya Sharma','Detail','Read Chapter 5 aloud and write 10 difficult words with meanings.')),
('DEMO01', 'D_HW_4', 'D_HW_4', CURRENT_DATE::text, 'Class 1', 'EVS', 'Priya Sharma', 'Draw and color 5 fruits names in EVS notebook.',
 jsonb_build_object('Homework_ID','D_HW_4','Date',CURRENT_DATE::text,'Class','Class 1','Subject','EVS','Teacher','Priya Sharma','Detail','Draw and color 5 fruits names in EVS notebook.')),
('DEMO01', 'D_HW_5', 'D_HW_5', CURRENT_DATE::text, 'LKG', 'Hindi', 'Priya Sharma', 'अ से अः तक दो बार साफ़ अक्षरों में लिखें।',
 jsonb_build_object('Homework_ID','D_HW_5','Date',CURRENT_DATE::text,'Class','LKG','Subject','Hindi','Teacher','Priya Sharma','Detail','अ से अः तक दो बार साफ़ अक्षरों में लिखें।'))
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 5. Homework Tracker (Class 5 copy checking sample)
INSERT INTO public.homework_tracker (
  school_id, record_key, student_id, hw_date, class_name, subject, status, raw_data
) VALUES
('DEMO01', 'D_HWT_1', 'D_STU101', CURRENT_DATE::text, 'Class 5', 'Maths', 'Completed',
 jsonb_build_object('record_id','D_HWT_1','Student_ID','D_STU101','Date',CURRENT_DATE::text,'Class','Class 5','Subject','Maths','Status','Completed')),
('DEMO01', 'D_HWT_2', 'D_STU103', CURRENT_DATE::text, 'Class 5', 'Maths', 'Incomplete',
 jsonb_build_object('record_id','D_HWT_2','Student_ID','D_STU103','Date',CURRENT_DATE::text,'Class','Class 5','Subject','Maths','Status','Incomplete')),
('DEMO01', 'D_HWT_3', 'D_STU104', CURRENT_DATE::text, 'Class 5', 'Maths', 'Completed',
 jsonb_build_object('record_id','D_HWT_3','Student_ID','D_STU104','Date',CURRENT_DATE::text,'Class','Class 5','Subject','Maths','Status','Completed'))
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 6. Daily Student Attendance & Behavior Records
INSERT INTO public.behavior_records (
  school_id, record_key, behavior_id, student_id, class_name, record_date, is_present, discipline, remark, raw_data
) VALUES
('DEMO01', 'D_BHV_101', 'D_BHV_101', 'D_STU101', 'Class 5', CURRENT_DATE::text, 'Present', 'Good', 'Very active in Maths class.',
 jsonb_build_object('Behavior_ID','D_BHV_101','Student_ID','D_STU101','Class','Class 5','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Very active in Maths class.')),
('DEMO01', 'D_BHV_102', 'D_BHV_102', 'D_STU102', 'Class 1', CURRENT_DATE::text, 'Present', 'Good', 'Neat uniform and punctual.',
 jsonb_build_object('Behavior_ID','D_BHV_102','Student_ID','D_STU102','Class','Class 1','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Neat uniform and punctual.')),
('DEMO01', 'D_BHV_103', 'D_BHV_103', 'D_STU103', 'Class 5', CURRENT_DATE::text, 'Absent', 'Good', 'Parent informed: fever.',
 jsonb_build_object('Behavior_ID','D_BHV_103','Student_ID','D_STU103','Class','Class 5','Date',CURRENT_DATE::text,'Is_Present','Absent','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Parent informed: fever.')),
('DEMO01', 'D_BHV_104', 'D_BHV_104', 'D_STU104', 'Class 5', CURRENT_DATE::text, 'Present', 'Good', 'Excellent handwriting.',
 jsonb_build_object('Behavior_ID','D_BHV_104','Student_ID','D_STU104','Class','Class 5','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Excellent handwriting.')),
('DEMO01', 'D_BHV_105', 'D_BHV_105', 'D_STU105', 'Class 3', CURRENT_DATE::text, 'Present', 'Needs Improvement', 'Reminder to trim nails.',
 jsonb_build_object('Behavior_ID','D_BHV_105','Student_ID','D_STU105','Class','Class 3','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','No','Uniform_Clean','Yes','Discipline','Needs Improvement','Remark','Reminder to trim nails.')),
('DEMO01', 'D_BHV_106', 'D_BHV_106', 'D_STU106', 'Class 3', CURRENT_DATE::text, 'Present', 'Good', 'Polite and helpful.',
 jsonb_build_object('Behavior_ID','D_BHV_106','Student_ID','D_STU106','Class','Class 3','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Polite and helpful.')),
('DEMO01', 'D_BHV_107', 'D_BHV_107', 'D_STU107', 'LKG', CURRENT_DATE::text, 'Present', 'Good', 'Enjoyed poem recitation.',
 jsonb_build_object('Behavior_ID','D_BHV_107','Student_ID','D_STU107','Class','LKG','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Enjoyed poem recitation.')),
('DEMO01', 'D_BHV_108', 'D_BHV_108', 'D_STU108', 'Nursery', CURRENT_DATE::text, 'Present', 'Good', 'Happy and cheerful.',
 jsonb_build_object('Behavior_ID','D_BHV_108','Student_ID','D_STU108','Class','Nursery','Date',CURRENT_DATE::text,'Is_Present','Present','Is_Bathed','Yes','Nails_Clean','Yes','Uniform_Clean','Yes','Discipline','Good','Remark','Happy and cheerful.'))
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 7. Staff Attendance (Recent check-ins)
INSERT INTO public.staff_attendance (
  school_id, record_key, user_id, staff_name, record_date, status, check_in, check_out, raw_data
) VALUES
('DEMO01', 'D_SATT_1', 'DEMO_MGR01', 'Rajesh Verma', CURRENT_DATE::text, 'Present', '08:45 AM', '02:40 PM',
 jsonb_build_object('User_ID','DEMO_MGR01','Name','Rajesh Verma','Date',CURRENT_DATE::text,'Status','Present','Check_In','08:45 AM','Check_Out','02:40 PM','Mode','Campus QR')),
('DEMO01', 'D_SATT_2', 'DEMO_TCH01', 'Priya Sharma', CURRENT_DATE::text, 'Present', '08:52 AM', '02:35 PM',
 jsonb_build_object('User_ID','DEMO_TCH01','Name','Priya Sharma','Date',CURRENT_DATE::text,'Status','Present','Check_In','08:52 AM','Check_Out','02:35 PM','Mode','Campus QR')),
('DEMO01', 'D_SATT_3', 'DEMO_DRV01', 'Ramesh Kumar', CURRENT_DATE::text, 'Present', '08:10 AM', '03:05 PM',
 jsonb_build_object('User_ID','DEMO_DRV01','Name','Ramesh Kumar','Date',CURRENT_DATE::text,'Status','Present','Check_In','08:10 AM','Check_Out','03:05 PM','Mode','GPS')),
('DEMO01', 'D_SATT_4', 'DEMO_CLK01', 'Sandeep Yadav', CURRENT_DATE::text, 'Late', '09:18 AM', '02:45 PM',
 jsonb_build_object('User_ID','DEMO_CLK01','Name','Sandeep Yadav','Date',CURRENT_DATE::text,'Status','Late','Check_In','09:18 AM','Check_Out','02:45 PM','Mode','Campus QR'))
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 8. Exam Datesheet (Half-Yearly Exam)
INSERT INTO public.exam_datesheet (
  school_id, record_key, exam_name, class_name, subject, exam_date, exam_time, raw_data
) VALUES
('DEMO01', 'D_DS_1', 'Half-Yearly 2026', 'Class 5', 'Hindi', '2026-12-15', '09:30 AM - 12:00 PM', '{"Exam_Name":"Half-Yearly 2026","Class":"Class 5","Subject":"Hindi","Date":"2026-12-15","Time":"09:30 AM - 12:00 PM"}'::jsonb),
('DEMO01', 'D_DS_2', 'Half-Yearly 2026', 'Class 5', 'English', '2026-12-17', '09:30 AM - 12:00 PM', '{"Exam_Name":"Half-Yearly 2026","Class":"Class 5","Subject":"English","Date":"2026-12-17","Time":"09:30 AM - 12:00 PM"}'::jsonb),
('DEMO01', 'D_DS_3', 'Half-Yearly 2026', 'Class 5', 'Maths', '2026-12-19', '09:30 AM - 12:00 PM', '{"Exam_Name":"Half-Yearly 2026","Class":"Class 5","Subject":"Maths","Date":"2026-12-19","Time":"09:30 AM - 12:00 PM"}'::jsonb),
('DEMO01', 'D_DS_4', 'Half-Yearly 2026', 'Class 5', 'EVS / Science', '2026-12-21', '09:30 AM - 12:00 PM', '{"Exam_Name":"Half-Yearly 2026","Class":"Class 5","Subject":"EVS / Science","Date":"2026-12-21","Time":"09:30 AM - 12:00 PM"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 9. Live Van GPS & Route Stops (Van 1)
INSERT INTO public.bus_tracking (
  school_id, record_key, bus_id, driver_name, current_location, last_updated, raw_data
) VALUES
('DEMO01', 'Van 1', 'Van 1', 'Ramesh Kumar', 'Near Model Town Chowk', now()::text,
 jsonb_build_object('Bus_ID','Van 1','Driver_Name','Ramesh Kumar','Latitude',28.7041,'Longitude',77.1025,'Speed',24,'Status','Running','Current_Location','Near Model Town Chowk','Last_Updated',now()::text))
ON CONFLICT (school_id, record_key) DO NOTHING;

INSERT INTO public.route_stops (
  school_id, record_key, bus_id, stop_name, stop_order, latitude, longitude, raw_data
) VALUES
('DEMO01', 'D_STP_1', 'Van 1', 'Model Town Gate', 1, 28.7005, 77.0980, '{"Bus_ID":"Van 1","Stop_Name":"Model Town Gate","Stop_Order":1,"Latitude":28.7005,"Longitude":77.0980,"ETA":"08:05 AM"}'::jsonb),
('DEMO01', 'D_STP_2', 'Van 1', 'Gandhi Nagar Chowk', 2, 28.7022, 77.1004, '{"Bus_ID":"Van 1","Stop_Name":"Gandhi Nagar Chowk","Stop_Order":2,"Latitude":28.7022,"Longitude":77.1004,"ETA":"08:15 AM"}'::jsonb),
('DEMO01', 'D_STP_3', 'Van 1', 'Civil Lines Crossing', 3, 28.7041, 77.1025, '{"Bus_ID":"Van 1","Stop_Name":"Civil Lines Crossing","Stop_Order":3,"Latitude":28.7041,"Longitude":77.1025,"ETA":"08:25 AM"}'::jsonb),
('DEMO01', 'D_STP_4', 'Van 1', 'Station Road', 4, 28.7068, 77.1060, '{"Bus_ID":"Van 1","Stop_Name":"Station Road","Stop_Order":4,"Latitude":28.7068,"Longitude":77.1060,"ETA":"08:35 AM"}'::jsonb),
('DEMO01', 'D_STP_5', 'Van 1', 'Model Public School Campus', 5, 28.7090, 77.1095, '{"Bus_ID":"Van 1","Stop_Name":"Model Public School Campus","Stop_Order":5,"Latitude":28.7090,"Longitude":77.1095,"ETA":"08:45 AM"}'::jsonb)
ON CONFLICT (school_id, record_key) DO NOTHING;

-- 10. Phase 3 Unified Vault (app_module_records — EVERY remaining module!)
INSERT INTO public.app_module_records (school_id, module_key, record_key, raw_data) VALUES

-- 10a. Exam Marks (Report Card ready!)
('DEMO01', 'exam_marks', 'D_MK_101', '{"id":"D_MK_101","examName":"Half-Yearly 2026","studentId":"D_STU101","studentName":"Aarav Gupta","className":"Class 5","subject":"Maths","marksObtained":92,"maxMarks":100,"grade":"A+"}'::jsonb),
('DEMO01', 'exam_marks', 'D_MK_102', '{"id":"D_MK_102","examName":"Half-Yearly 2026","studentId":"D_STU101","studentName":"Aarav Gupta","className":"Class 5","subject":"Hindi","marksObtained":88,"maxMarks":100,"grade":"A"}'::jsonb),
('DEMO01', 'exam_marks', 'D_MK_103', '{"id":"D_MK_103","examName":"Half-Yearly 2026","studentId":"D_STU101","studentName":"Aarav Gupta","className":"Class 5","subject":"English","marksObtained":85,"maxMarks":100,"grade":"A"}'::jsonb),
('DEMO01', 'exam_marks', 'D_MK_104', '{"id":"D_MK_104","examName":"Half-Yearly 2026","studentId":"D_STU103","studentName":"Vihaan Singh","className":"Class 5","subject":"Maths","marksObtained":78,"maxMarks":100,"grade":"B+"}'::jsonb),
('DEMO01', 'exam_marks', 'D_MK_105', '{"id":"D_MK_105","examName":"Half-Yearly 2026","studentId":"D_STU104","studentName":"Zoya Khan","className":"Class 5","subject":"Maths","marksObtained":96,"maxMarks":100,"grade":"A+"}'::jsonb),

-- 10b. School Holidays
('DEMO01', 'school_holidays', 'D_HOL_1', '{"id":"D_HOL_1","title":"Republic Day","date":"2027-01-26","type":"National Holiday","note":"Flag hoisting at 8:30 AM"}'::jsonb),
('DEMO01', 'school_holidays', 'D_HOL_2', '{"id":"D_HOL_2","title":"Holi Break","date":"2027-03-22","type":"Festival","note":"School closed for Holi"}'::jsonb),
('DEMO01', 'school_holidays', 'D_HOL_3', '{"id":"D_HOL_3","title":"Winter Vacation","date":"2027-01-01","type":"Vacation","note":"Resumes on 10 Jan"}'::jsonb),

-- 10c. Parent Reviews (for Admission Poster & Reviews showcase)
('DEMO01', 'parent_reviews', 'D_REV_1', '{"id":"D_REV_1","studentId":"D_STU101","studentName":"Aarav Gupta","className":"Class 5","parentName":"Amit Gupta","fatherName":"Amit Gupta","parentMobile":"9999900003","rating":5,"category":"डिजिटल ऐप सुविधा","reviewText":"मोबाइल ऐप से फ़ीस रसीद और वैन लोकेशन घर बैठे दिखती है — बहुत भरोसेमंद स्कूल है!","marketingConsent":true,"status":"approved","featured":true,"source":"parent_portal","createdAt":"2026-12-18T10:00:00Z","updatedAt":"2026-12-18T10:00:00Z"}'::jsonb),
('DEMO01', 'parent_reviews', 'D_REV_2', '{"id":"D_REV_2","studentId":"D_STU104","studentName":"Zoya Khan","className":"Class 5","parentName":"Imran Khan","fatherName":"Imran Khan","parentMobile":"9999900012","rating":5,"category":"पढ़ाई व रिज़ल्ट","reviewText":"शिक्षकों का व्यवहार और पढ़ाई का स्तर बहुत अच्छा है। रोज़ का होमवर्क समय पर मिलता है।","marketingConsent":true,"status":"approved","featured":true,"source":"parent_portal","createdAt":"2026-12-20T11:30:00Z","updatedAt":"2026-12-20T11:30:00Z"}'::jsonb),
('DEMO01', 'parent_reviews', 'D_REV_3', '{"id":"D_REV_3","studentId":"D_STU106","studentName":"Diya Nair","className":"Class 3","parentName":"Suresh Nair","fatherName":"Suresh Nair","parentMobile":"9999900014","rating":5,"category":"अनुशासन व संस्कार","reviewText":"अनुशासन और साफ़-सफ़ाई के साथ बच्चों की देखभाल सराहनीय है।","marketingConsent":true,"status":"approved","featured":false,"source":"parent_portal","createdAt":"2026-12-22T09:15:00Z","updatedAt":"2026-12-22T09:15:00Z"}'::jsonb),

-- 10d. PTM Session & Sample Attendance Records
('DEMO01', 'ptm_sessions', 'D_PTM_1', '{"id":"D_PTM_1","title":"Half-Yearly Result PTM","date":"2027-01-10","startTime":"09:00","endTime":"12:30","venue":"School Campus Hall","targetClass":"All","showDues":true,"slotMinutes":20,"notes":"बच्चे के रिपोर्ट कार्ड व पढ़ाई पर व्यक्तिगत चर्चा।","status":"upcoming","createdBy":"Rajesh Verma","createdAt":"2026-12-26T09:00:00Z","updatedAt":"2026-12-26T09:00:00Z"}'::jsonb),
('DEMO01', 'ptm_records', 'D_PTM_1__D_STU101', '{"key":"D_PTM_1__D_STU101","sessionId":"D_PTM_1","studentId":"D_STU101","studentName":"Aarav Gupta","className":"Class 5","parentMobile":"9999900003","rsvpStatus":"going","preferredSlot":"9:20 AM – 9:40 AM","attendanceStatus":"pending","attendee":"Father","note":"पढ़ाई व व्यवहार संतोषजनक है।","followUpDate":"","updatedBy":"Priya Sharma","updatedAt":"2026-12-27T10:00:00Z"}'::jsonb),
('DEMO01', 'ptm_records', 'D_PTM_1__D_STU104', '{"key":"D_PTM_1__D_STU104","sessionId":"D_PTM_1","studentId":"D_STU104","studentName":"Zoya Khan","className":"Class 5","parentMobile":"9999900012","rsvpStatus":"going","preferredSlot":"9:40 AM – 10:00 AM","attendanceStatus":"pending","attendee":"Mother","note":"क्लास में उत्कृष्ट प्रदर्शन।","followUpDate":"","updatedBy":"Priya Sharma","updatedAt":"2026-12-27T10:15:00Z"}'::jsonb),

-- 10e. Staff Salary Config & 1 Month Sample Payroll
('DEMO01', 'staff_salary_config', 'DEMO_TCH01', '{"userId":"DEMO_TCH01","name":"Priya Sharma","designation":"Teacher","monthlySalary":12000,"perDayDeduction":400}'::jsonb),
('DEMO01', 'staff_salary_config', 'DEMO_DRV01', '{"userId":"DEMO_DRV01","name":"Ramesh Kumar","designation":"Driver","monthlySalary":9500,"perDayDeduction":320}'::jsonb),
('DEMO01', 'staff_salary_config', 'DEMO_CLK01', '{"userId":"DEMO_CLK01","name":"Sandeep Yadav","designation":"Clerk","monthlySalary":10500,"perDayDeduction":350}'::jsonb),
('DEMO01', 'staff_salary_payroll', 'D_PAY_2026_12_TCH01', '{"id":"D_PAY_2026_12_TCH01","month":"2026-12","userId":"DEMO_TCH01","name":"Priya Sharma","designation":"Teacher","baseSalary":12000,"presentDays":24,"absentDays":0,"deduction":0,"netPayable":12000,"status":"Paid","paidDate":"2026-12-28"}'::jsonb),

-- 10f. Fee Promises
('DEMO01', 'fee_promises', 'D_PRM_1', '{"id":"D_PRM_1","studentId":"D_STU103","studentName":"Vihaan Singh","className":"Class 5","parentMobile":"9999900011","promisedAmount":3000,"promiseDate":"2027-01-05","note":"दो महीने की फ़ीस एक साथ जमा होगी","status":"pending","createdBy":"Rajesh Verma"}'::jsonb),
('DEMO01', 'fee_promises', 'D_PRM_2', '{"id":"D_PRM_2","studentId":"D_STU105","studentName":"Kabir Mehta","className":"Class 3","parentMobile":"9999900013","promisedAmount":1300,"promiseDate":"2027-01-03","note":"UPI से भुगतान का वादा","status":"pending","createdBy":"Rajesh Verma"}'::jsonb),

-- 10g. Weekly Tests & Syllabus Tracker
('DEMO01', 'weekly_tests', 'D_WT_1', '{"id":"D_WT_1","title":"Maths Tables & Fractions","className":"Class 5","subject":"Maths","date":"2026-12-20","maxMarks":20,"teacher":"Priya Sharma"}'::jsonb),
('DEMO01', 'syllabus_tracker', 'D_SYL_1', '{"id":"D_SYL_1","className":"Class 5","subject":"Maths","chapter":"Chapter 4: Fractions","status":"Completed","progressPct":100,"teacher":"Priya Sharma"}'::jsonb),
('DEMO01', 'syllabus_tracker', 'D_SYL_2', '{"id":"D_SYL_2","className":"Class 5","subject":"Hindi","chapter":"पाठ 7: समय का महत्व","status":"In Progress","progressPct":65,"teacher":"Priya Sharma"}'::jsonb),

-- 10h. Issued Certificates Register (1 Bonafide + 1 TC sample)
('DEMO01', 'school_certificates', 'CERT_DEMO_001', '{"recordKey":"CERT_DEMO_001","certificateNo":"DEMO/2026-27/BON/0001","sequenceNo":1,"type":"BONAFIDE","session":"2026-27","lang":"hi","issuedAt":"2026-12-20T10:30:00Z","issueDate":"2026-12-20","issuedBy":"Rajesh Verma","studentId":"D_STU101","admissionNo":"ADM101","rollNo":"1","studentName":"Aarav Gupta","fatherName":"Amit Gupta","motherName":"Neha Gupta","className":"Class 5","dob":"2015-05-12","dobWords":"Twelfth May Two Thousand Fifteen","address":"Model Town, New Delhi","mobile":"9999900003","srnOrPen":"","admissionDate":"2022-04-01","conduct":"Good","purpose":"Scholarship / Bank Account","reasonForLeaving":"","leavingDate":"","promotedTo":"","workingDays":"","daysPresent":"","remarks":"","pendingFeeAtIssue":1500,"feeOverrideReason":"Demo sample","includePhoto":false,"status":"issued"}'::jsonb),
('DEMO01', 'school_certificates', 'CERT_DEMO_002', '{"recordKey":"CERT_DEMO_002","certificateNo":"DEMO/2026-27/TC/0001","sequenceNo":2,"type":"TC","session":"2026-27","lang":"hi","issuedAt":"2026-12-18T12:00:00Z","issueDate":"2026-12-18","issuedBy":"Rajesh Verma","studentId":"D_STU109","admissionNo":"ADM109","rollNo":"5","studentName":"Rohan Sharma","fatherName":"Mukesh Sharma","motherName":"Sunita Sharma","className":"Class 5","dob":"2015-09-10","dobWords":"Tenth September Two Thousand Fifteen","address":"Civil Lines, New Delhi","mobile":"9999900017","srnOrPen":"","admissionDate":"2021-04-01","conduct":"Good","purpose":"","reasonForLeaving":"Family shifted to another city","leavingDate":"2026-12-18","promotedTo":"Class 6","workingDays":"180","daysPresent":"168","remarks":"All dues cleared.","pendingFeeAtIssue":0,"feeOverrideReason":"","includePhoto":false,"status":"issued"}'::jsonb),

-- 10i. Staff Exit & Handover Sample (Deactivation + Transfer Log)
('DEMO01', 'staff_deactivated', 'demo:demo_tch02', '{"key":"demo:demo_tch02","userId":"DEMO_TCH02","username":"9999900006","name":"Neha Tiwari","designation":"Teacher","active":true,"deactivatedAt":"2026-12-22T14:00:00Z","deactivatedBy":"Rajesh Verma","handoverKey":"HND_DEMO_001","reason":"Relocation to home town"}'::jsonb),
('DEMO01', 'staff_handovers', 'HND_DEMO_001', '{"recordKey":"HND_DEMO_001","handoverNo":"DEMO/HND/2026-27/0001","sequenceNo":1,"session":"2026-27","createdAt":"2026-12-22T14:00:00Z","exitDate":"2026-12-22","staffUserId":"DEMO_TCH02","staffUsername":"9999900006","staffName":"Neha Tiwari","staffDesignation":"Teacher","staffMobile":"9999900006","handoverToUserId":"DEMO_TCH01","handoverToUsername":"9999900002","handoverToName":"Priya Sharma","handoverToDesignation":"Teacher","reason":"Relocation to home town","notes":"Class 3 notebooks, register and attendance sheet handed over cleanly.","checklist":{"loginDeactivated":true,"copiesHandedOver":true,"feesVerified":true,"dataReturned":true,"idCardKeysReturned":true},"pendingSummary":{"pendingTasksCount":0,"pendingTaskTitles":[],"incompleteCopiesCount":0,"assignedClasses":["Class 3"],"assignedSubjects":["English","EVS"],"feeReceiptsCount":0,"feeCollectedTotal":0,"pendingFollowupsCount":0},"processedBy":"Rajesh Verma","status":"completed"}'::jsonb),

-- 10j. Demo UPI Setting & Prospectus Rules
('DEMO01', 'upi_settings', 'default', '{"upiId":"demo.school@upi","payeeName":"Model Public School Demo","enabled":true,"note":"यह केवल डेमो UPI ID है — असली भुगतान न करें।"}'::jsonb),
('DEMO01', 'prospectus_rules', 'default', '{"summerTiming":"08:00 AM – 01:30 PM","winterTiming":"09:00 AM – 02:30 PM","feeDueDay":"10","tcNoticeDays":"15","transportNoticeDays":"30","minAttendancePct":"75","customNotesHi":"यह एक सुरक्षित लाइव डेमो पोर्टल है।","customNotesEn":"This is a safe live demo portal."}'::jsonb)

ON CONFLICT (school_id, module_key, record_key) DO NOTHING;
