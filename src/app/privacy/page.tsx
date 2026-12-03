import { LegalPage } from "@/components/legal-page";

export const metadata = { title: "Privacy Notice" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Notice">
      <p>We follow the Data Privacy Act of 2012 (RA 10173). We collect only what we need to run your review:</p>
      <ul className="list-disc pl-6">
        <li>Your email address and sign-in details</li>
        <li>Your exam and major</li>
        <li>Your answers, scores and bookmarks, so we can track your progress</li>
        <li>Payment records (we do not store card or e-wallet numbers; our payment provider handles them)</li>
      </ul>
      <p>You may ask us to delete your data at any time.</p>
    </LegalPage>
  );
}
