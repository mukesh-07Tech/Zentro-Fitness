import { Link } from 'react-router-dom';
import { supabase, q } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { useBase } from '../../contexts/TenantContext.jsx';
import { Async, Badge, Page, Panel, useAsync } from '../../components/ui.jsx';
import { loadAvatar, initials } from '../../lib/avatar';
import { fmtD } from '../../lib/util';

const Row = ({ k, v }) => <div className="prow"><span>{k}</span><b>{v || '—'}</b></div>;

export default function Profile() {
  const { user, profile, role } = useAuth();
  const base = useBase();
  const st = useAsync(async () => {
    const [avatar, cp, tp, mem, asg] = await Promise.all([
      loadAvatar(user.id),
      role === 'client' ? q(supabase.from('client_profiles').select('*').eq('id', user.id).maybeSingle()) : null,
      role === 'trainer' ? q(supabase.from('trainer_profiles').select('*').eq('id', user.id).maybeSingle()) : null,
      role === 'client' ? q(supabase.from('client_memberships').select('ends_on,plan:membership_plans(name)').eq('client_id', user.id).order('ends_on', { ascending: false }).limit(1)) : null,
      role === 'client' ? q(supabase.from('trainer_assignments').select('trainer_id').eq('client_id', user.id).eq('status', 'active').maybeSingle()) : role === 'trainer' ? q(supabase.from('trainer_assignments').select('id').eq('trainer_id', user.id).eq('status', 'active')) : null,
    ]);
    let trainer = null;
    if (role === 'client' && asg) trainer = (await q(supabase.from('trainer_directory').select('full_name').eq('id', asg.trainer_id).maybeSingle()))?.full_name;
    return { avatar, cp, tp, mem: mem?.[0], trainer, clients: role === 'trainer' ? asg?.length : null };
  }, [user.id, role]);
  return (
    <Page eyebrow="Account" title="My profile" actions={<Link className="btn p sm" to={`${base}/settings`}>Edit profile & password</Link>}>
      <Async state={st}>{(d) => (
        <div className="g2">
          <Panel>
            <div className="row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
              {d.avatar ? <img className="avatar" src={d.avatar} alt="" style={{ width: 84, height: 84 }} /> : <span className="avatar" style={{ width: 84, height: 84, fontSize: 28 }}>{initials(profile.full_name)}</span>}
              <div><h3>{profile.full_name}</h3><Badge tone="ok">{role}</Badge> <Badge tone={profile.approval_status === 'approved' ? 'ok' : 'warn'}>{profile.approval_status}</Badge></div>
            </div>
            <Row k="Email" v={<>{profile.email || user.email} <Badge tone={profile.email_verified ? 'ok' : 'warn'}>{profile.email_verified ? 'verified' : 'not verified'}</Badge></>} />
            <Row k="Phone" v={profile.phone} /><Row k="Timezone" v={profile.timezone} /><Row k="Member since" v={fmtD(profile.created_at)} />
          </Panel>
          {role === 'client' && <Panel title="Fitness details"><Row k="Age" v={d.cp?.age} /><Row k="Goal" v={d.cp?.fitness_goal} /><Row k="Experience" v={d.cp?.experience_level} /><Row k="Membership" v={d.mem ? `${d.mem.plan?.name} (until ${fmtD(d.mem.ends_on)})` : 'None'} /><Row k="Trainer" v={d.trainer} /></Panel>}
          {role === 'trainer' && <Panel title="Professional details"><Row k="Specialization" v={d.tp?.specialization} /><Row k="Experience" v={d.tp?.experience_years != null ? d.tp.experience_years + ' years' : null} /><Row k="Certifications" v={d.tp?.certifications} /><Row k="Qualifications" v={d.tp?.qualifications} /><Row k="Active clients" v={d.clients} /><Row k="Bio" v={d.tp?.bio} /></Panel>}
        </div>)}</Async>
    </Page>
  );
}
