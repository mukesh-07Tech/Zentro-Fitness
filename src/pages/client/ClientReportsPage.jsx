import { useAuth } from '../../contexts/AuthContext';
import { Page } from '../../components/ui.jsx';
import ClientReports from '../../components/ClientReports.jsx';

export default function ClientReportsPage() {
  const { user, profile } = useAuth();
  return <Page eyebrow="Client" title="Daily reports"><ClientReports clientId={user.id} name={profile.full_name} /></Page>;
}
