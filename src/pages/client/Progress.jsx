import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { Page, RangePicker, defaultRange } from '../../components/ui.jsx';
import ProgressCharts from '../../components/ProgressCharts.jsx';

export default function Progress() {
  const { user } = useAuth(); const [range, setRange] = useState(defaultRange(30));
  return <Page eyebrow="Client" title="My progress" actions={<RangePicker value={range} onChange={setRange} />}><ProgressCharts clientId={user.id} range={range} /></Page>;
}
