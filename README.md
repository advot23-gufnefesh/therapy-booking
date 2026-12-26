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

## תשלום חובה דרך Peach

תור נקבע רק אחרי תשלום:
1. המטופל בוחר שעה ולוחץ "המשך לתשלום". התור נשמר כ"ממתין לתשלום" ל-15 דקות ומועבר לדף התשלום של Peach (השם, המייל והטלפון ממולאים מראש).
2. אחרי התשלום Peach פונה לפונקציה `payment-verify`, והמטופל חוזר לאתר (`#/paid/<id>`). בשני המקרים השרת **בודק את התשלום מול ה-API של Peach** לפני שהתור מאושר, כי ההודעות של Peach לא חתומות.
3. לאחר האישור נשלח מייל אישור. תור שלא שולם בזמן משתחרר.
4. מסך ההמתנה לתשלום בודק לבד כל כמה שניות אם התשלום התקבל. אם יש תקלה, אפשר לדווח ממנו עם צילום של אישור התשלום: הפונקציה `payment-report` שולחת אותו במייל לארגון (הצילום לא נשמר במסד), והשעה נשמרת עד 24 שעות נוספות.
5. מנהל יכול לסמן תור כ"שולם" ידנית (לשונית הזמנות). תשלומים שהגיעו אחרי שהתור שוחרר מופיעים שם תחת "תשלומים שדורשים בדיקה".

הגדרות (פעם אחת):
- מפתח API: ב-Peach → Developer Tools → Add API Key, ואז בטרמינל: `supabase secrets set PEACH_API_KEY=...` (לא לשמור בגיט).
- מומלץ: שדה מותאם בקמפיין בשם פנימי `booking_ref`, כדי שכל תשלום יקושר לתור בוודאות. בלעדיו ההתאמה נעשית לפי המייל של המשלם.
- אופציונלי: `PEACH_MIN_AMOUNT` (סכום מינימלי בש"ח), ו-`PAYMENT_SUM` ב-`web/src/lib.js` למילוי הסכום מראש.
