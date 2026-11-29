import { PassportPanel } from '../../../components/certificates/passport';
import { CertificateHistory } from '../../../components/certificates/history';
export default function Page() {
  return (
    <main className="container py-12">
      <PassportPanel />
      <CertificateHistory />
    </main>
  );
}
