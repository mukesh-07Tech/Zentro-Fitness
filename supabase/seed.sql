-- Demo plan values taken from the marketing site (editable by admins in the app). No nutrition data is seeded on purpose.
insert into public.membership_plans(name, price_inr, duration_days, benefits, facilities, trainer_access) values
 ('Basic', 1499, 30, '["Gym floor access","Locker room"]', '["Cardio","Free weights"]', false),
 ('Premium', 2499, 30, '["All Basic benefits","All group classes"]', '["Functional zone"]', false),
 ('Elite', 3999, 30, '["All Premium benefits","Guest passes"]', '["Recovery area"]', true),
 ('Personal Training', 7999, 30, '["Dedicated coach","Custom program","Weekly check-ins"]', '["All facilities"]', true)
on conflict do nothing;
insert into public.exercise_categories(name) values ('Strength'),('Cardio'),('Mobility'),('Functional'),('HIIT') on conflict do nothing;
