# Clinic booking: setup guide

Your website runs on Google. Bookings are kept in a private Google Sheet, emails go out from Gmail, and approved visits go into Google Calendar. You don't need to rent a server.

Use the clinic's own Google account, not a personal one. Turn on 2-Step Verification for it, because it holds patients' personal and health information.

## 1. Add the files
1. In the clinic's Google account, create a new Google Sheet. Name it "Clinic records". Don't share it.
2. In the sheet, open **Extensions > Apps Script**.
3. Open `Code.gs`. Delete what is there and paste in everything from the `Code.gs` file.
4. Press **+** beside Files, choose **HTML**, and name it exactly `Index`. Delete what is there and paste in everything from `Index.html`.
5. Open **Project Settings** (the gear) and tick **Show "appsscript.json" manifest file in editor**.
6. Go back to the editor, open `appsscript.json`, and replace its contents with the `appsscript.json` file.
7. Save.

## 2. Run setup once
1. At the top of the editor, choose the function **setup** and press **Run**.
2. Google asks for permission. It may say the app isn't verified, because it is your own private script. Check that you are in the clinic's account and that this is the script you just made, then choose **Advanced** and continue.
3. Your sheet now has three new tabs: Bookings, Log and Config. Don't edit or rename them by hand.
4. Read the **Execution log** at the bottom of the editor. If it shows a **WARNING** that the sheet is shared, remove those people in **Share**. Also check that **General access** in Share says **Restricted**.

## 3. Put it online
1. Press **Deploy > New deployment**, and choose **Web app**.
2. Set **Execute as** to **Me**, and **Who has access** to **Anyone**.
3. Press **Deploy** and copy the web app link. It ends in `/exec`.

- **Patients' link:** the link you copied.
- **Staff link:** the same link with `?page=staff` at the end.

## 4. Fill in your clinic
Open the staff link and sign in with the clinic's email. A 6-digit code is emailed to you. Then open **Settings** and add:
- clinic name and address
- GCash number and QR code picture
- bank name, account name, account number and bank QR code (leave empty if you only use GCash)
- secretary's Viber link (in a Viber Business account: More > Business Account > Business Account Settings; or just type the mobile number and the site makes the link)
- patient page link (paste the patients' link)
- doctors, with their days, morning and afternoon hours, and the most patients allowed in each session
- closed days, including Holy Week and other holidays that move each year
- staff emails, so the secretary can sign in

Patients can't book until you add the Viber link and at least one way to pay.

Only the clinic account can change the clinic details, the Viber link, the payment details and the staff list. This stops anyone else from changing where patients send money. Other staff can change doctors and closed days. Every change is saved in the Activity page, with the names of the fields that changed.

The patient page link must be the web app link that ends in `/exec`.

**Using a doctor's own Google Calendar:** in that doctor's Google Calendar, share it with the clinic's account and allow it to make changes to events. Then paste the calendar's ID (under "Integrate calendar") into Settings. If it is left empty, visits go into the clinic account's calendar.

## 5. Try it before patients use it
Do one online and one onsite booking with your own email. Check that:
- [ ] the page works on your Android phone and your computer
- [ ] **Open Viber** opens the secretary's chat, on an Android phone and an iPhone
- [ ] scanning each QR code shows the clinic's account name
- [ ] after you approve, the email arrives and is not in Spam
- [ ] the visit is in Google Calendar on the right day and session
- [ ] the online visit's email has a Google Meet link
- [ ] cancelling removes the patient from the calendar

Then remove your test patient from **Patients**.

## Each clinic day
1. Open the staff link. **Today** lists everyone expected.
2. Tap **Arrived** when a patient comes in. The first patient to arrive is patient 1, the next is patient 2, and so on. Online patients don't get a number; tap **Joined**.
3. Tap **Visited** when the visit is finished.
4. Shortly after midnight, anyone still "Expected" is marked **Not visited**. Anyone who arrived is marked **Visited**. Any payment you did not approve is marked **Payment not received**. **After that, the record is final and can't be changed**, so check Today before the day ends. Until then, **Undo** fixes a wrong tap.

## Good to know
- **Approve payments before the visit day ends.** A payment waiting for approval keeps its place until then. If you are sure no money arrived, open the patient's record and choose **Cancel visit** to free the place sooner.
- **Already installed an earlier version?** Replace all three files, run **setup** again and allow the new permission (it closes each day automatically). Then use **Deploy > Manage deployments > Edit > New version**.
- Patients book a morning or an afternoon, not an exact hour. A session shows "Full" when it reaches the limit in Settings.
- In Google Calendar, clinic patients of one session share one entry with the list of names. Each online visit has its own entry and video link.
- An unpaid place is held for 1 hour, then released.
- If a doctor blocks a whole morning or afternoon in Google Calendar, patients can't book it. Blocking only part of it does not close the session. Changes can take 5 minutes to show.
- Prices are fixed in `Code.gs`, on the line that starts with `const PRICE`.
- A free Gmail account can send emails to about 100 people a day this way.
- Google may show a small notice above the page saying it was made with Apps Script.
- After changing the code, use **Deploy > Manage deployments > Edit > New version**, so the link stays the same.
- The site says **Strictly no refund**: patients must agree before they pay, and it is repeated in emails and when they cancel. This covers patients who cancel or do not come. If the clinic cancels, agree on a new date or the payment with the patient.
- Every design uses the clinic's five colors, listed at the top of `Index.html`.

## Privacy: read before opening to patients
The site now keeps birthdays, contact details and health answers. Under the Philippine Data Privacy Act, health information is sensitive and needs extra care.

**What the site already does**
- Health answers are never put in the Viber message, emails, Google Calendar or the activity log.
- Staff see them only after signing in and opening a patient's record. Every opening is saved in the Google Sheet's **Log** tab as "minor". The Activity page shows only the important changes.
- Patients must agree before their details are saved.
- Staff stay signed in only while the browser tab is open, for up to 6 hours. Closing the tab signs them out.
- After 20 wrong sign-in codes in a day, that email can't sign in until the next day. Each wrong code is saved in the Log tab.
- Other websites can't show the clinic page inside their own page.

**What the clinic must do**
- [ ] Never share the Google Sheet. Anyone who can open it can read every record.
- [ ] Turn on 2-Step Verification for the clinic account and for every staff email.
- [ ] Press **Sign out** on shared computers.
- [ ] Remove a staff email in Settings as soon as that person leaves.
- [ ] Prepare a privacy notice, and ask a professional or the National Privacy Commission what you must register.
- [ ] Ask how long health records must be kept before removing any patient's information.

This is a booking and patient information form. It does not replace the doctor's own medical records.
