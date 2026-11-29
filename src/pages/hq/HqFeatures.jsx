import { useState } from 'react';
import { supabase, q } from '../../lib/supabase';
import { Async, Badge, Modal, Page, Panel, Table, useAsync } from '../../components/ui.jsx';
import { Area, Confirm, slugKey, useCanWrite, useRpc } from './hq.jsx';

// Reusable animated colored toggle switch
function ColorToggle({ checked, onChange, disabled, label, dangerOff = false, size = '' }) {
  return (
    <div
      role="switch"
      aria-checked={checked}
      tabIndex={disabled ? -1 : 0}
      className={`switch-wrap ${checked ? 'checked' : ''} ${dangerOff ? 'danger-off' : ''} ${disabled ? 'disabled' : ''}`}
      onClick={() => { if (!disabled && onChange) onChange(!checked); }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === ' ' || e.key === 'Enter')) {
          e.preventDefault();
          if (onChange) onChange(!checked);
        }
      }}
    >
      <div className={`switch-track ${size}`}>
        <div className="switch-thumb" />
      </div>
      {label && <span className="switch-label">{label}</span>}
    </div>
  );
}

export default function HqFeatures() {
  const [selectedGym, setSelectedGym] = useState('');
  const [search, setSearch] = useState('');
  const [m, setM] = useState(null);
  const [sw, setSw] = useState(null);
  const [toggleModal, setToggleModal] = useState(null);

  const canWrite = useCanWrite('features');
  const [call, busy] = useRpc();

  // Load gyms for the gym selector
  const gyms = useAsync(() => q(supabase.from('gyms').select('id,name,slug').order('name')), []);

  // Set default selected gym once gyms load
  const activeGymId = selectedGym || (gyms.data?.[0]?.id || '');

  const st = useAsync(async () => {
    const [features, cats, pf, plans, gymDetail] = await Promise.all([
      q(supabase.from('features').select('*').order('sort')),
      q(supabase.from('feature_categories').select('*').order('sort')),
      q(supabase.from('plan_features').select('feature_id,plan_id,enabled')),
      q(supabase.from('plans').select('id,name').neq('status', 'archived').order('display_order')),
      activeGymId ? q(supabase.rpc('hq_gym_detail', { p_gym: activeGymId })) : null,
    ]);
    return { features, cats, pf, plans, gymDetail };
  }, [activeGymId]);

  const save = (f, patch, msg) => call('hq_save_feature', { p: { id: f.id, ...patch } }, msg, st.reload);

  const currentGym = (gyms.data || []).find((g) => g.id === activeGymId);
  const gymPlanName = st.data?.gymDetail?.subscription?.plan_name || 'No subscription';
  const effectiveFeatures = st.data?.gymDetail?.features || {};
  const overrides = st.data?.gymDetail?.overrides || [];
  const overrideMap = new Map(overrides.map((o) => [o.feature_id, o]));

  const applyToggle = (feature, enable) => {
    setToggleModal({
      feature,
      enable,
      reason: enable ? 'Enabled by HQ for ' + (currentGym?.name || 'gym') : 'Disabled by HQ for ' + (currentGym?.name || 'gym')
    });
  };

  const confirmToggle = async () => {
    if (!toggleModal) return;
    const { feature, enable, reason } = toggleModal;
    await call('hq_set_feature_override', {
      p_gym: activeGymId,
      p_feature: feature.id,
      p_enabled: enable,
      p_reason: reason || (enable ? 'Enabled' : 'Disabled'),
      p_starts: null,
      p_expires: null
    }, enable ? `Enabled ${feature.name} for ${currentGym?.name}` : `Disabled ${feature.name} for ${currentGym?.name}`, () => {
      setToggleModal(null);
      st.reload();
    });
  };

  const restoreDefault = async (feature) => {
    await call('hq_restore_feature_defaults', {
      p_gym: activeGymId,
      p_feature: feature.id
    }, `Restored plan default for ${feature.name}`, () => {
      st.reload();
    });
  };

  return (
    <Area area="features">
      <Page eyebrow="ZENTRO HQ" title="Feature catalog" actions={canWrite && <button className="btn p sm" onClick={() => setM({ isNew: true, key: '', name: '', description: '', category: st.data?.cats[0]?.key, is_core: false, public_listing: true, is_internal: false, sort: 0 })}>Add feature</button>}>
        <Panel title="Select Gym to manage features">
          <div className="row" style={{ alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <label style={{ minWidth: 260, margin: 0 }}>
              <b>Gym:</b>
              <select value={activeGymId} onChange={(e) => setSelectedGym(e.target.value)} style={{ marginTop: 4 }}>
                {(gyms.data || []).map((g) => (
                  <option key={g.id} value={g.id}>{g.name} ({g.slug})</option>
                ))}
              </select>
            </label>
            {currentGym && (
              <div style={{ marginTop: 18 }}>
                <span className="mut">Active Plan: </span>
                <b>{gymPlanName}</b>
                <span className="mut" style={{ marginLeft: 16 }}>Status: </span>
                <Badge tone={st.data?.gymDetail?.gym?.status === 'active' ? 'ok' : 'bad'}>
                  {st.data?.gymDetail?.gym?.status || 'active'}
                </Badge>
              </div>
            )}
          </div>
          <p className="mut" style={{ marginTop: 10, fontSize: '.9rem' }}>
            Select a gym to see and toggle features specifically for that gym based on its plan. When you toggle or disable any feature here, it immediately updates that gym's entitlements version and takes effect for all users (admins, trainers, clients) in that gym.
          </p>
        </Panel>

        <div className="row" style={{ margin: '12px 0 10px', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <input placeholder="Search features by name or key…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 260 }} />
          {canWrite && overrides.length > 0 && (
            <button className="btn sm" onClick={() => call('hq_restore_feature_defaults', { p_gym: activeGymId, p_feature: null }, 'All plan defaults restored for ' + currentGym?.name, st.reload)}>
              Restore all plan defaults for {currentGym?.name}
            </button>
          )}
        </div>

        <Async state={st}>{({ features, cats, pf, plans }) => cats.map((c) => {
          const list = features.filter((f) => f.category_id === c.id && (!search || (f.name + f.key).toLowerCase().includes(search.toLowerCase())));
          if (!list.length) return null;
          return (
            <Panel key={c.id} title={c.name}>
              <Table rows={list} cols={[
                {
                  label: 'Feature',
                  render: (f) => (
                    <>
                      <b>{f.name}</b>
                      {!f.is_globally_enabled && <Badge tone="bad" style={{ marginLeft: 6 }}>off platform-wide</Badge>}
                      <div className="mut"><small>{f.key}{f.description ? ` · ${f.description}` : ''}</small></div>
                    </>
                  )
                },
                {
                  label: 'In plan?',
                  render: (f) => {
                    if (f.is_core) return <Badge tone="ok">Core (all plans)</Badge>;
                    const inThisGymPlan = plans.some((p) => p.name === gymPlanName && pf.some((x) => x.feature_id === f.id && x.plan_id === p.id && x.enabled));
                    return inThisGymPlan ? <Badge tone="ok">Included in {gymPlanName}</Badge> : <Badge tone="mut">Not in {gymPlanName}</Badge>;
                  }
                },
                {
                  label: `Status for ${currentGym?.name || 'Gym'}`,
                  render: (f) => {
                    const isEnabled = Boolean(effectiveFeatures[f.key]);
                    const ov = overrideMap.get(f.id);
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <span className="row" style={{ alignItems: 'center', gap: 6 }}>
                          <Badge tone={isEnabled ? 'ok' : 'bad'}>{isEnabled ? 'Active' : 'Locked'}</Badge>
                        </span>
                        {ov ? (
                          <span className="mut" style={{ fontSize: '.75rem', color: ov.enabled ? 'var(--acc)' : '#ff8a7e' }}>
                            Override: {ov.enabled ? 'Force Enabled' : 'Force Disabled'}
                          </span>
                        ) : null}
                      </div>
                    );
                  }
                },
                {
                  label: 'Gym Toggle',
                  render: (f) => {
                    if (f.is_core) return <span className="mut" style={{ fontSize: '.8rem' }}>Always on (Core)</span>;
                    if (!f.is_globally_enabled) return <span className="mut" style={{ fontSize: '.8rem' }}>Platform-wide off</span>;
                    const isEnabled = Boolean(effectiveFeatures[f.key]);
                    const ov = overrideMap.get(f.id);
                    return (
                      <span className="row" style={{ alignItems: 'center', gap: 10 }}>
                        <ColorToggle
                          checked={isEnabled}
                          disabled={busy || !canWrite}
                          dangerOff={true}
                          label={isEnabled ? 'Enabled' : 'Disabled'}
                          onChange={(next) => applyToggle(f, next)}
                        />
                        {ov && (
                          <button
                            type="button"
                            className="btn sm"
                            style={{ padding: '0 8px', fontSize: '.72rem', height: 28, minHeight: 28 }}
                            title="Reset to plan default"
                            disabled={busy}
                            onClick={() => restoreDefault(f)}
                          >
                            Reset
                          </button>
                        )}
                      </span>
                    );
                  }
                },
                {
                  label: 'Platform switch',
                  render: (f) => (
                    <ColorToggle
                      checked={f.is_globally_enabled}
                      disabled={busy || !canWrite}
                      size="sm"
                      label={f.is_globally_enabled ? 'On' : 'Off'}
                      onChange={(next) => {
                        if (next) save(f, { is_globally_enabled: true }, 'Feature switched on platform-wide');
                        else setSw(f);
                      }}
                    />
                  )
                },
                {
                  label: '',
                  render: (f) => canWrite && <button className="btn sm" onClick={() => setM({ ...f, category: c.key })}>Edit</button>
                }
              ]} />
            </Panel>
          );
        })}</Async>

        {/* Modal to configure gym toggle override */}
        <Modal open={!!toggleModal} onClose={() => setToggleModal(null)} title={`${toggleModal?.enable ? 'Enable' : 'Disable'} ${toggleModal?.feature?.name} for ${currentGym?.name}`}>
          {toggleModal && (
            <div>
              <p>
                {toggleModal.enable
                  ? `Granting access to ${toggleModal.feature.name} for ${currentGym?.name}. All trainers, admins, and clients in this gym will immediately gain access.`
                  : `Removing access to ${toggleModal.feature.name} for ${currentGym?.name}. All users in this gym will immediately lose access to this feature.`}
              </p>
              <label style={{ marginTop: 12 }}>
                Reason / Note:
                <input
                  value={toggleModal.reason}
                  onChange={(e) => setToggleModal({ ...toggleModal, reason: e.target.value })}
                  placeholder="e.g. Requested by gym owner"
                />
              </label>
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
                <button type="button" className="btn" onClick={() => setToggleModal(null)}>Cancel</button>
                <button
                  type="button"
                  className={'btn ' + (toggleModal.enable ? 'p' : 'danger')}
                  disabled={busy}
                  onClick={confirmToggle}
                >
                  {busy ? 'Saving…' : (toggleModal.enable ? 'Enable for all users in gym' : 'Disable for all users in gym')}
                </button>
              </div>
            </div>
          )}
        </Modal>

        <Modal open={!!m} onClose={() => setM(null)} title={m?.isNew ? 'Add feature' : `Edit ${m?.name}`}>
          {m && (<><div className="fgrid">
            <label>Name<input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value, key: m.isNew ? `${m.category}.${slugKey(e.target.value).replace(/-/g, '_')}` : m.key })} /></label>
            <label>Category<select value={m.category} onChange={(e) => setM({ ...m, category: e.target.value })}>{st.data.cats.map((c) => <option key={c.id} value={c.key}>{c.name}</option>)}</select></label>
            <label>Key<input value={m.key} disabled={!m.isNew} onChange={(e) => setM({ ...m, key: e.target.value })} /><small className="mut">{m.isNew ? 'category.name, lowercase. The application code that enforces a feature must use this key.' : 'Fixed.'}</small></label>
            <label>Sort<input type="number" value={m.sort ?? 0} onChange={(e) => setM({ ...m, sort: e.target.value })} /></label>
            <label className="wide">Description<input value={m.description || ''} onChange={(e) => setM({ ...m, description: e.target.value })} /></label>
            <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!m.is_core} onChange={(e) => setM({ ...m, is_core: e.target.checked })} />Core (always available to every active gym)</label>
            <label className="row" style={{ alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!m.is_internal} onChange={(e) => setM({ ...m, is_internal: e.target.checked })} />Internal (never shown publicly)</label></div>
            {m.isNew && <p className="mut"><small>A new feature only controls something once the application checks its key. Adding a row here does not by itself add a module.</small></p>}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn" onClick={() => setM(null)}>Cancel</button>
              <button className="btn p" disabled={busy || !m.name.trim() || !/^[a-z_]+\.[a-z0-9_]+$/.test(m.key)} onClick={() => call('hq_save_feature', { p: { id: m.isNew ? null : m.id, key: m.key, name: m.name, description: m.description, category: m.category, is_core: !!m.is_core, is_internal: !!m.is_internal, sort: m.sort } }, 'Feature saved', () => { setM(null); st.reload(); })}>Save</button></div></>)}
        </Modal>
        <Confirm open={!!sw} onClose={() => setSw(null)} danger title={`Switch off ${sw?.name} for every gym?`} confirmLabel="Switch off" busy={busy} onConfirm={() => save(sw, { is_globally_enabled: false }, 'Feature switched off').then(() => setSw(null))}>
          <p className="mut">Every gym loses this feature immediately, including gyms with an override. Existing data is kept. You can switch it back on at any time.</p></Confirm>
      </Page></Area>
  );
}
