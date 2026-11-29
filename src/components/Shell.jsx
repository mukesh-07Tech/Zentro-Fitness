import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Bell, ChevronLeft, ChevronRight, Menu, Plus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import ProfileMenu from './ProfileMenu.jsx';
import { useBase, useTenant } from '../contexts/TenantContext.jsx';
import { Banners } from './Gate.jsx';

function QuickAdd({ items }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  if (!items?.length) return null;
  return (
    <div className="menu" ref={box}>
      <button className="btn p sm" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}><Plus size={14} />&nbsp;Add</button>
      {open && <div className="menu-pop" role="menu" style={{ minWidth: 200 }}>{items.map(([to, label]) => <Link key={to} role="menuitem" to={to} onClick={() => setOpen(false)}>{label}</Link>)}</div>}
    </div>
  );
}

function BellLink() {
  const { user } = useAuth();
  const base = useBase();
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    const load = async () => { const { count } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', user.id).is('read_at', null); if (live) setN(count || 0); };
    load();
    const ch = supabase.channel('bell-' + user.id).on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, load).subscribe();
    return () => { live = false; supabase.removeChannel(ch); };
  }, [user.id]);
  return <Link className="iconbtn" to={`${base}/notifications`} aria-label={`Notifications${n ? `, ${n} unread` : ''}`}><Bell size={18} />{n > 0 && <span className="dot">{n > 9 ? '9+' : n}</span>}</Link>;
}

export default function Shell({ links, quick }) {
  const base = useBase();
  const tenant = useTenant();
  const gym = tenant?.gym;
  const isPlatform = tenant?.isPlatform;
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(() => {
    try { return localStorage.getItem('forge_sidebar_min') === 'true'; } catch { return false; }
  });

  const toggleMinimize = () => {
    const next = !minimized;
    setMinimized(next);
    try { localStorage.setItem('forge_sidebar_min', String(next)); } catch { /* ignore */ }
  };

  const handleLogoClick = (e) => {
    e.preventDefault();
    window.location.hash = `#${base}`;
    window.location.reload();
  };

  return (
    <div className={'pw' + (minimized ? ' min' : '')}>
      <div className={'side' + (open ? ' open' : '') + (minimized ? ' min' : '')}>
        <div className="side-head">
          <a className="logo" href={`/#${base}`} onClick={handleLogoClick} title="Reload / Dashboard">
            <img src={minimized ? '/favicon.png' : '/logo.png'} alt="ZENTRO FITNESS" />
          </a>
          <button
            className="min-btn"
            onClick={toggleMinimize}
            title={minimized ? 'Expand sidebar' : 'Minimize sidebar'}
            aria-label="Toggle sidebar"
          >
            {minimized ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
        </div>

        {/* Tenant gym branding pill in sidebar */}
        {!minimized && gym && !isPlatform && (
          <div className="gym-badge-side" title={gym.name}>
            {gym.logo_url ? (
              <img src={gym.logo_url} alt={gym.name} className="gym-badge-logo" />
            ) : (
              <div className="gym-badge-avatar">{gym.name.charAt(0).toUpperCase()}</div>
            )}
            <div className="gym-badge-info">
              <span className="gym-badge-name">{gym.name}</span>
              <span className="gym-badge-tag">Gym Workspace</span>
            </div>
          </div>
        )}

        {links.map(([to, label, Icon]) => (
          <NavLink
            key={to}
            to={to}
            end={to.split('/').length <= 2}
            onClick={() => setOpen(false)}
            title={minimized ? label : undefined}
          >
            {Icon && <Icon size={16} />}
            <span className="link-text">{label}</span>
          </NavLink>
        ))}
      </div>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <div className="topbar">
          <button className="burger" onClick={() => setOpen(!open)} aria-label="Menu"><Menu /></button>
          <a href={`/#${base}`} onClick={handleLogoClick} style={{ display: 'flex', alignItems: 'center' }} title="Reload / Dashboard">
            <img className="toplogo" src="/logo.png" alt="" height="26" />
          </a>
          {gym && !isPlatform && (
            <div className="topbar-gym-badge">
              {gym.logo_url ? (
                <img src={gym.logo_url} alt="" className="topbar-gym-logo" />
              ) : (
                <span className="topbar-gym-dot" />
              )}
              <span className="topbar-gym-name">{gym.name}</span>
            </div>
          )}
          <div className="grow" />
          <QuickAdd items={quick} /><BellLink /><ProfileMenu />
        </div>
        <Banners />
        <Outlet />
      </div>
    </div>
  );
}
