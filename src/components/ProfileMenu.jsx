import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Settings, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useBase, useTenant } from '../contexts/TenantContext.jsx';
import { loadAvatar, initials } from '../lib/avatar';
import { useAsync } from './ui.jsx';

// Profile icon (top right). Opens a menu with the person's details, "View profile" and "Sign out".
export default function ProfileMenu() {
  const { user, profile, role, signOut } = useAuth();
  const base = useBase();
  const tenant = useTenant();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const av = useAsync(() => loadAvatar(user.id), [user.id]);

  useEffect(() => {
    const reload = () => av.reload();
    window.addEventListener('forge-avatar', reload);
    return () => window.removeEventListener('forge-avatar', reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const go = (to) => { setOpen(false); nav(to); };
  const Avatar = ({ size = 38 }) => (av.data
    ? <img className="avatar" src={av.data} alt="" style={{ width: size, height: size }} />
    : <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.36 }}>{initials(profile?.full_name)}</span>);

  return (
    <div className="menu" ref={box}>
      <button className="menu-btn" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label="Profile menu"><Avatar /></button>
      {open && (
        <div className="menu-pop" role="menu">
          <div className="menu-head"><Avatar size={46} /><div style={{ minWidth: 0 }}><b>{profile?.full_name}</b><small>{profile?.email || user.email}</small><span className="badge ok">{tenant?.isPlatform ? `platform ${tenant.platformRole || ''}` : role}</span></div></div>
          <button role="menuitem" onClick={() => go(`${base}/profile`)}><User size={16} />View profile</button>
          <button role="menuitem" onClick={() => go(`${base}/settings`)}><Settings size={16} />Settings</button>
          <button role="menuitem" className="out" onClick={async () => { setOpen(false); await signOut(); nav('/login'); }}><LogOut size={16} />Sign out</button>
        </div>)}
    </div>
  );
}
