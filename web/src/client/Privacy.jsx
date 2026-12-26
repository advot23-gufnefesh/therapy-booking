import React from "react";
import { L } from "../prefs.js";
import { useTitle } from "../ctx.jsx";
import { Header, WaLink } from "./ui.jsx";

// Draft, not approved for publishing yet. Still missing (do not invent): a contact name and email for privacy
// questions, and how long details are kept. No automatic deletion exists, so none is promised here.
const UPDATED = "";   // the date of publishing

const text = () => [
  [L("מי אחראי למידע", "Who is responsible"), <p>{L("אדוות - ארגון משפחות הפצועים (ע\"ר), עמותה מספר 580798080, חלקת השדה 23, קדומים 4485600.", "Advot, organization of families of the wounded, registered association 580798080, Helkat HaSadeh 23, Kedumim 4485600, Israel.")}<br />{L("לשאלות על פרטיות", "Privacy questions")}: <WaLink /></p>],
  [L("איזה מידע נשמר", "What is kept"), <ul>
    <li><strong>{L("פרטי הרשמה", "Registration")}:</strong> {L("שם פרטי, שם משפחה, טלפון ומייל.", "first name, last name, phone and email.")}</li>
    <li><strong>{L("סיסמה", "Password")}:</strong> {L("נשמרת כך שאי אפשר לקרוא אותה, גם לא על ידי הצוות.", "stored in a form that nobody can read, including the team.")}</li>
    <li><strong>{L("טיפולים", "Treatments")}:</strong> {L("מועד, מטפל או מטפלת, סוג הטיפול, הגעה, שינויי מועד וביטולים.", "time, therapist, treatment type, attendance, changes and cancellations.")}</li>
    <li><strong>{L("תשלומים", "Payments")}:</strong> {L("אם שולם, הסכום ומספר העסקה. פרטי כרטיס האשראי נמסרים ישירות לחברת הסליקה ואינם נשמרים באתר.", "whether it was paid, the amount and the transaction number. Card details go straight to the payment company and are not kept on this site.")}</li>
    <li><strong>{L("דיווח על תקלה בתשלום", "Reporting a payment problem")}:</strong> {L("אם שלחת אישור תשלום, הוא מגיע לתיבת המייל של הצוות ואינו נשמר באתר. כדאי לבדוק שלא מופיעים בו פרטי כרטיס מלאים.", "if you send a payment confirmation, it goes to the team's mailbox and is not kept on this site. Check that it does not show full card details.")}</li>
    <li><strong>{L("אבטחה", "Security")}:</strong> {L("רישום של ניסיונות כניסה והרשמה, שבו המייל וכתובת הרשת אינם מופיעים בצורה גלויה.", "a record of sign-in and registration attempts, in which the email and network address do not appear in plain form.")}</li>
  </ul>],
  [L("למה המידע נחוץ", "Why it is needed"), <p>{L("כדי לזהות אותך בכניסה, לקבוע טיפולים ולשנות אותם, לאשר תשלום ולטפל בהחזר, לשלוח אישור למייל, ליצור איתך קשר לגבי הטיפול ולהגן על האתר משימוש לרעה. המידע אינו נמכר ואינו משמש לפרסום. אין חובה בחוק למסור את הפרטים, אבל בלעדיהם אי אפשר לקבוע טיפול דרך האתר.", "To recognize you when you sign in, book and change treatments, confirm payment and handle refunds, email you a confirmation, contact you about a treatment, and protect the site from misuse. The information is not sold and is not used for advertising. The law does not require you to give these details, but without them you cannot book through the site.")}</p>],
  [L("מי רואה את המידע", "Who sees it"), <><p>{L("בארגון, מנהלי המערכת. מטופלים אחרים אינם יכולים לראות את הפרטים שלך. כדי שהאתר יפעל, חלק מהמידע עובר דרך ספקי שירות:", "Within the organization, the system administrators. Other clients cannot see your details. For the site to work, some of the information passes through service providers:")}</p><ul>
    <li><strong>Peach</strong>: {L("סליקת התשלום. מקבלת שם, מייל, טלפון ופרטי תשלום.", "payment. Receives your name, email, phone and payment details.")}</li>
    <li><strong>Supabase</strong>: {L("אחסון מסד הנתונים, בשרתים בגרמניה.", "database hosting, on servers in Germany.")}</li>
    <li><strong>Google</strong>: {L("שליחת המיילים וטעינת הגופן של האתר.", "sending emails and loading the site's typeface.")}</li>
    <li><strong>GitHub</strong>: {L("אחסון דפי האתר. פרטי מטופלים אינם נשמרים שם.", "hosting the site's pages. Client details are not kept there.")}</li>
  </ul><p>{L("לחיצה על קישור לוואטסאפ או ליומן Google פותחת שירות חיצוני, שחלה עליו מדיניות הפרטיות שלו.", "A link to WhatsApp or Google Calendar opens an outside service, with its own privacy policy.")}</p></>],
  [L("כמה זמן המידע נשמר", "How long it is kept"), <p>{L("הפרטים נשמרים כל עוד החשבון קיים. רישומי תשלום וביטול נשמרים גם לאחר מחיקת החשבון, לצורך הנהלת חשבונות.", "Your details are kept as long as the account exists. Payment and cancellation records are kept after an account is deleted, for bookkeeping.")}</p>],
  [L("אבטחה", "Security"), <p>{L("המידע עובר בחיבור מוצפן, כל אדם רואה רק את הטיפולים שלו, ומספר ניסיונות הכניסה מוגבל. אחרי 24 שעות ללא פעילות החיבור נסגר. אין מערכת שחסינה לחלוטין.", "Information travels over an encrypted connection, each person sees only their own treatments, and sign-in attempts are limited. After 24 hours without activity you are signed out. No system is completely immune.")}</p>],
  [L("מה נשמר בדפדפן שלך", "What your browser keeps"), <p>{L("החיבור לחשבון, השפה, הגדרות הנגישות ובחירת סוג הטיפול והמטפל. אין באתר כלי מעקב או פרסום. במחשב משותף כדאי ללחוץ על \"יציאה\" בסיום.", "Your sign-in, language, accessibility settings, and your choice of treatment and therapist. There are no tracking or advertising tools. On a shared computer, sign out when you finish.")}</p>],
  [L("הזכויות שלך", "Your rights"), <p>{L("אפשר לבקש לראות את המידע שנשמר עליך, לתקן אותו או למחוק את החשבון, דרך הוואטסאפ שלמעלה. אפשר גם לפנות לרשות להגנת הפרטיות.", "You can ask to see the information kept about you, correct it or delete your account, through the WhatsApp number above. You can also contact the Israeli Privacy Protection Authority.")}</p>],
];

export default function Privacy({ signedIn }) {
  useTitle(L("מדיניות הפרטיות", "Privacy policy"));
  return (
    <div className="shell">
      <Header signedIn={signedIn} />
      <main id="main" tabIndex={-1} className="prose">
        <h1>{L("מדיניות הפרטיות", "Privacy policy")}</h1>
        {UPDATED && <p className="sub">{L("עודכן", "Updated")}: {UPDATED}</p>}
        {text().map(([h, body]) => <section key={h}><h2>{h}</h2>{body}</section>)}
        <a className="btn btn-line" href="#/">{L("חזרה", "Back")}</a>
      </main>
    </div>
  );
}
