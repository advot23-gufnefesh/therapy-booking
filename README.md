# מערכת זימון תורים

- **אתר:** GitHub Pages (נבנה אוטומטית מ-`web/` בכל push ל-`main`)
- **שרת ומסד נתונים:** Supabase – `supabase/migrations` (סכמה + RLS), `supabase/functions` (התחברות, מייל אישור)

## סודות – אף אחד מהם לא נמצא בקוד
| איפה | מה |
|---|---|
| GitHub → Settings → Secrets → Actions | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (מפתח ציבורי, מוגן ע"י RLS) |
| Supabase → Edge Functions → Secrets | `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `CLINIC_NAME`, `ALLOWED_ORIGINS` |

## הוספת מנהל
1. Supabase → Authentication → Users → Add user (מייל + סיסמה, Auto Confirm).
2. SQL Editor: `insert into public.admins (user_id) select id from auth.users where email = 'המייל';`
3. כניסה: `<כתובת האתר>/admin/` (אתר נפרד עם התחברות נפרדת)

## העברה לחשבונות אחרים
1. `supabase link --project-ref <חדש>` → `supabase db push` → `supabase functions deploy client-auth --no-verify-jwt` + `send-confirmation`
2. להגדיר מחדש את הסודות בטבלה למעלה (כולל `ALLOWED_ORIGINS` עם כתובת האתר החדשה).
3. להעביר את הריפו (GitHub → Settings → Transfer) ולעדכן את סודות ה-Actions.
