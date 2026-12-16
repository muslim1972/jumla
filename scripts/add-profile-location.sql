-- ============================================================
-- ترحيل إضافة إحداثيات الموقع الجغرافي (latitude, longitude) إلى جدول profiles
-- وتحديث دالة handle_new_user() لحفظها تلقائياً عند التسجيل
-- نفّذ هذا الملف في SQL Editor داخل لوحة تحكم Supabase عند التحديث
-- ============================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  user_role TEXT;
  initial_status TEXT;
  lat_val DOUBLE PRECISION;
  lng_val DOUBLE PRECISION;
BEGIN
  user_role := COALESCE(NEW.raw_user_meta_data->>'role', 'guest');

  IF user_role = 'admin' THEN
    initial_status := 'approved';
  ELSE
    initial_status := 'pending';
  END IF;

  lat_val := NULLIF(NEW.raw_user_meta_data->>'latitude', '')::DOUBLE PRECISION;
  lng_val := NULLIF(NEW.raw_user_meta_data->>'longitude', '')::DOUBLE PRECISION;

  INSERT INTO public.profiles (
    id,
    full_name,
    role,
    assigned_merchants,
    phone,
    approval_status,
    latitude,
    longitude
  )
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'full_name',
    user_role,
    COALESCE(NEW.raw_user_meta_data->'assigned_merchants', '[]'::jsonb),
    NULLIF(NEW.raw_user_meta_data->>'phone', ''),
    initial_status,
    lat_val,
    lng_val
  );
  RETURN NEW;
END;
$$;

-- تعبئة الإحداثيات للحسابات المسجلة مسبقاً من بيانات التسجيل في auth.users
UPDATE public.profiles p
SET
  latitude = NULLIF(u.raw_user_meta_data->>'latitude', '')::DOUBLE PRECISION,
  longitude = NULLIF(u.raw_user_meta_data->>'longitude', '')::DOUBLE PRECISION
FROM auth.users u
WHERE p.id = u.id
  AND (p.latitude IS NULL OR p.longitude IS NULL)
  AND u.raw_user_meta_data->>'latitude' IS NOT NULL
  AND u.raw_user_meta_data->>'longitude' IS NOT NULL;
