import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Activity, BarChart3, Bell, Calendar as Cal, CalendarCheck, ClipboardList, CreditCard, Dumbbell, FileText, Footprints, Droplets, Home, Moon, QrCode, Salad, ScanLine, Settings as Cog, Scale, ShieldCheck, UserCheck, Users, Utensils, Target, ArrowLeftRight, Building2, Layers, Puzzle, Package, Receipt, LineChart, LifeBuoy, Megaphone, ScrollText } from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { useTenant } from './contexts/TenantContext.jsx';
import { FeatureRoute, GymBlocked } from './components/Gate.jsx';
import { allowed, featuresForPath } from './lib/entitlements';
import { configured } from './lib/supabase';
import Shell from './components/Shell.jsx';
import { Spinner } from './components/ui.jsx';

const L = (f, n = 'default') => lazy(() => f().then((m) => ({ default: m[n] })));
const A = {
  Profile: L(() => import('./pages/shared/Profile.jsx')), Verify: L(() => import('./pages/auth/Auth.jsx'), 'VerifyEmail'), QrAdmin: L(() => import('./pages/admin/QrAdmin.jsx')),
  Login: L(() => import('./pages/auth/Auth.jsx'), 'Login'), Register: L(() => import('./pages/auth/Auth.jsx'), 'Register'),
  Forgot: L(() => import('./pages/auth/Auth.jsx'), 'Forgot'), Reset: L(() => import('./pages/auth/Auth.jsx'), 'Reset'), Status: L(() => import('./pages/auth/Auth.jsx'), 'Status'),
  AdminDash: L(() => import('./pages/admin/AdminDashboard.jsx')), Approvals: L(() => import('./pages/admin/Approvals.jsx')), People: L(() => import('./pages/admin/People.jsx')),
  AdminClient: L(() => import('./pages/shared/ClientDetail.jsx'), 'AdminClient'), Plans: L(() => import('./pages/admin/AdminCrud.jsx'), 'Plans'), Exercises: L(() => import('./pages/admin/AdminCrud.jsx'), 'Exercises'),
  Foods: L(() => import('./pages/admin/AdminCrud.jsx'), 'Foods'), Payments: L(() => import('./pages/admin/AdminCrud.jsx'), 'Payments'), AdminAtt: L(() => import('./pages/admin/AdminAttendance.jsx')),
  AdminCal: L(() => import('./pages/shared/CalendarPages.jsx'), 'AdminCalendar'), AdminReports: L(() => import('./pages/admin/AdminReports.jsx')),
  TDash: L(() => import('./pages/trainer/TrainerDashboard.jsx')), Requests: L(() => import('./pages/trainer/Requests.jsx')), MyClients: L(() => import('./pages/trainer/MyClients.jsx')),
  TClient: L(() => import('./pages/shared/ClientDetail.jsx'), 'TrainerClient'), Builder: L(() => import('./pages/trainer/WorkoutBuilder.jsx')), Planner: L(() => import('./pages/trainer/NutritionPlanner.jsx')),
  Targets: L(() => import('./pages/trainer/Targets.jsx')), TAtt: L(() => import('./pages/trainer/TrainerAttendance.jsx')), TCal: L(() => import('./pages/shared/CalendarPages.jsx'), 'TrainerCalendar'),
  Handovers: L(() => import('./pages/shared/Handovers.jsx')), TReports: L(() => import('./pages/trainer/TrainerReports.jsx')),
  CDash: L(() => import('./pages/client/ClientDashboard.jsx')), MyTrainer: L(() => import('./pages/client/MyTrainer.jsx')), Membership: L(() => import('./pages/client/Membership.jsx')),
  MyWorkout: L(() => import('./pages/client/MyWorkout.jsx')), MyDiet: L(() => import('./pages/client/MyDiet.jsx')),
  Water: L(() => import('./pages/client/Trackers.jsx'), 'Water'), Sleep: L(() => import('./pages/client/Trackers.jsx'), 'Sleep'), Steps: L(() => import('./pages/client/Trackers.jsx'), 'Steps'), Weight: L(() => import('./pages/client/Trackers.jsx'), 'Weight'),
  Scan: L(() => import('./pages/client/Scanner.jsx')), CCal: L(() => import('./pages/shared/CalendarPages.jsx'), 'ClientCalendar'), Progress: L(() => import('./pages/client/Progress.jsx')), CReports: L(() => import('./pages/client/ClientReportsPage.jsx')),
  Notifs: L(() => import('./pages/shared/Notifications.jsx')), Settings: L(() => import('./pages/shared/Settings.jsx')),
  Subscription: L(() => import('./pages/admin/Subscription.jsx')), GymSupport: L(() => import('./pages/admin/Support.jsx')),
  Pricing: L(() => import('./pages/auth/GymOnboarding.jsx'), 'Pricing'), GymSignup: L(() => import('./pages/auth/GymOnboarding.jsx'), 'GymSignup'), GymSetup: L(() => import('./pages/auth/GymOnboarding.jsx'), 'GymSetup'),
  HqDash: L(() => import('./pages/hq/HqDashboard.jsx')), HqGyms: L(() => import('./pages/hq/HqGyms.jsx')), HqGym: L(() => import('./pages/hq/HqGymDetail.jsx')), HqApps: L(() => import('./pages/hq/HqApplications.jsx')),
  HqUsers: L(() => import('./pages/hq/HqUsers.jsx')), HqPlans: L(() => import('./pages/hq/HqPlans.jsx')), HqFeatures: L(() => import('./pages/hq/HqFeatures.jsx')), HqAddons: L(() => import('./pages/hq/HqAddons.jsx')),
  HqSubs: L(() => import('./pages/hq/HqSubscriptions.jsx')), HqBilling: L(() => import('./pages/hq/HqBilling.jsx')), HqAnalytics: L(() => import('./pages/hq/HqAnalytics.jsx')), HqSupport: L(() => import('./pages/hq/HqSupport.jsx')),
  HqAnnounce: L(() => import('./pages/hq/HqAnnouncements.jsx')), HqAudit: L(() => import('./pages/hq/HqAudit.jsx')), HqSettings: L(() => import('./pages/hq/HqSettings.jsx')),
};

const ADMIN = [['/admin', 'Dashboard', Home], ['/admin/approvals', 'Approvals', UserCheck], ['/admin/clients', 'Clients', Users], ['/admin/trainers', 'Trainers', ShieldCheck], ['/admin/admins', 'Staff & Admins', ShieldCheck], ['/admin/plans', 'Memberships', CreditCard], ['/admin/payments', 'Payments', CreditCard], ['/admin/exercises', 'Exercise library', Dumbbell], ['/admin/foods', 'Food database', Salad], ['/admin/attendance', 'Attendance', CalendarCheck], ['/admin/qr', 'QR codes', QrCode], ['/admin/handovers', 'Handovers', ArrowLeftRight], ['/admin/calendar', 'Calendar', Cal], ['/admin/reports', 'Reports', BarChart3], ['/admin/subscription', 'Subscription', Receipt], ['/admin/support', 'Support', LifeBuoy], ['/admin/notifications', 'Notifications', Bell], ['/admin/settings', 'Settings', Cog]];

// FORGE HQ. The 4th item is the platform permission area a staff role needs to see the link (the database enforces it independently).
const HQ = [['/hq', 'Dashboard', Home, 'analytics'], ['/hq/gyms', 'Gyms', Building2, 'gyms'], ['/hq/applications', 'Applications', UserCheck, 'gyms'], ['/hq/users', 'Users', Users, 'users'],
  ['/hq/plans', 'Plans & pricing', Layers, 'plans'], ['/hq/features', 'Features', Puzzle, 'features'], ['/hq/addons', 'Add-ons', Package, 'plans'], ['/hq/subscriptions', 'Subscriptions', Receipt, 'subscriptions'],
  ['/hq/billing', 'Payments & revenue', CreditCard, 'billing'], ['/hq/analytics', 'Analytics', LineChart, 'analytics'], ['/hq/support', 'Support', LifeBuoy, 'support'], ['/hq/announcements', 'Announcements', Megaphone, 'announcements'],
  ['/hq/audit', 'Audit logs', ScrollText, 'audit'], ['/hq/platform-settings', 'Platform settings', Cog, 'settings'], ['/hq/notifications', 'Notifications', Bell, null]];
const TRAINER = [['/trainer', 'Dashboard', Home], ['/trainer/requests', 'Requests', UserCheck], ['/trainer/clients', 'My clients', Users], ['/trainer/workouts', 'Workout builder', Dumbbell], ['/trainer/nutrition', 'Nutrition planner', Utensils], ['/trainer/targets', 'Targets & reminders', Target], ['/trainer/attendance', 'Attendance & QR', QrCode], ['/trainer/calendar', 'Calendar', Cal], ['/trainer/handovers', 'Handovers', ArrowLeftRight], ['/trainer/reports', 'Reports', FileText], ['/trainer/notifications', 'Notifications', Bell], ['/trainer/settings', 'Settings', Cog]];
const CLIENT = [['/client', 'Dashboard', Home], ['/client/trainer', 'My trainer', Users], ['/client/membership', 'Membership', CreditCard], ['/client/workout', 'My workout', Dumbbell], ['/client/diet', 'My diet', Utensils], ['/client/water', 'Water', Droplets], ['/client/sleep', 'Sleep', Moon], ['/client/steps', 'Steps', Footprints], ['/client/weight', 'Weight & body', Scale], ['/client/scan', 'Scan QR', ScanLine], ['/client/calendar', 'Calendar', Cal], ['/client/progress', 'Progress', Activity], ['/client/reports', 'Daily reports', ClipboardList], ['/client/notifications', 'Notifications', Bell], ['/client/settings', 'Settings', Cog]];

const QUICK_ADMIN = [['/admin/exercises?new=1', 'Exercise'], ['/admin/foods?new=1', 'Food'], ['/admin/plans?new=1', 'Membership plan'], ['/admin/payments?new=1', 'Payment'], ['/admin/calendar', 'Event or session']];
const QUICK_TRAINER = [['/trainer/workouts', 'Workout plan'], ['/trainer/nutrition', 'Meal plan'], ['/trainer/calendar', 'Session'], ['/trainer/targets', 'Reminder']];

const home = (role) => (role ? '/' + role : '/login');

function Guard({ role, children }) {
  const { session, profile, role: myRole, loading } = useAuth();
  const t = useTenant();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (t.loading && !t.data) return <Spinner />;
  if (t.isPlatform) return <Navigate to="/hq" replace />;
  if (profile && !profile.gym_id) return <Navigate to="/gym-setup" replace />;
  if (!profile || profile.approval_status !== 'approved') return <Navigate to="/status" replace />;
  if (myRole !== role) return <Navigate to={home(myRole)} replace />;
  if (t.gym && t.gym.status !== 'active') return <GymBlocked />;
  return children;
}
function Index() {
  const { session, profile, role, loading } = useAuth();
  const t = useTenant();
  if (loading) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (t.loading && !t.data) return <Spinner />;
  if (t.isPlatform) return <Navigate to="/hq" replace />;
  if (profile && !profile.gym_id) return <Navigate to="/gym-setup" replace />;
  if (!profile || profile.approval_status !== 'approved') return <Navigate to="/status" replace />;
  return <Navigate to={home(role)} replace />;
}
// FORGE HQ is for platform staff only. Everyone else is sent to their own area.
function HqGuard({ children }) {
  const { session, loading } = useAuth();
  const t = useTenant();
  if (loading || (t.loading && !t.data)) return <Spinner />;
  if (!session) return <Navigate to="/login" replace />;
  if (!t.isPlatform) return <Navigate to="/" replace />;
  return children;
}
// The sidebar shows only what this gym's plan includes. Uses the SAME route-to-feature table as the route guards.
function RoleShell({ links, quick }) {
  const t = useTenant();
  const ok = ([to]) => allowed(t.features, featuresForPath(to.split('?')[0]));
  return <Shell links={links.filter(ok)} quick={quick?.filter(ok)} />;
}
function HqShell() {
  const t = useTenant();
  return <Shell links={HQ.filter((l) => !l[3] || t.canPlatform(l[3]))} />;
}
// R(path, Component, props, feature): a route; when `feature` is given, direct URL access without it shows the upgrade message.
const R = (path, C, props, f) => <Route key={path} path={path} element={f ? <FeatureRoute f={f}><C {...props} /></FeatureRoute> : <C {...props} />} />;
const RF = (base) => (path, C, props) => R(path, C, props, featuresForPath(`${base}/${path.split('/')[0]}`));
const ra = RF('/admin'), rt = RF('/trainer'), rc = RF('/client');

export default function App() {
  if (!configured) {
    return (
      <div className="authwrap"><div className="authbox card">
        <img src="/logo.png" alt="ZENTRO FITNESS" height="40" /><h2>Connect Supabase</h2>
        <p className="mut">The portal needs your Supabase project. Open <code>public/runtime-config.js</code> (or set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>), then reload. See README.md for the full setup.</p>
      </div></div>
    );
  }
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/" element={<Index />} />
        {R('/login', A.Login)}{R('/register/client', A.Register, { role: 'client' })}{R('/register/trainer', A.Register, { role: 'trainer' })}
        {R('/register/gym', A.GymSignup)}{R('/gym/signup', A.GymSignup)}{R('/signup', A.GymSignup)}{R('/get-started', A.GymSignup)}
        {R('/pricing', A.Pricing)}{R('/gym-setup', A.GymSetup)}{R('/verify', A.Verify)}{R('/forgot', A.Forgot)}{R('/reset', A.Reset)}{R('/status', A.Status)}
        <Route path="/admin" element={<Guard role="admin"><RoleShell links={ADMIN} quick={QUICK_ADMIN} /></Guard>}>
          <Route index element={<A.AdminDash />} />{ra('profile', A.Profile)}{ra('qr', A.QrAdmin)}{ra('approvals', A.Approvals)}{ra('clients', A.People, { kind: 'client' })}{ra('clients/:id', A.AdminClient)}{ra('trainers', A.People, { kind: 'trainer' })}{ra('admins', A.People, { kind: 'admin' })}
          {ra('plans', A.Plans)}{ra('payments', A.Payments)}{ra('exercises', A.Exercises)}{ra('foods', A.Foods)}{ra('attendance', A.AdminAtt)}{ra('handovers', A.Handovers, { admin: true })}
          {ra('calendar', A.AdminCal)}{ra('reports', A.AdminReports)}{ra('notifications', A.Notifs, { admin: true })}{ra('subscription', A.Subscription)}{ra('support', A.GymSupport)}{ra('settings', A.Settings)}
        </Route>
        <Route path="/trainer" element={<Guard role="trainer"><RoleShell links={TRAINER} quick={QUICK_TRAINER} /></Guard>}>
          <Route index element={<A.TDash />} />{rt('profile', A.Profile)}{rt('requests', A.Requests)}{rt('clients', A.MyClients)}{rt('clients/:id', A.TClient)}{rt('workouts', A.Builder)}{rt('nutrition', A.Planner)}
          {rt('targets', A.Targets)}{rt('attendance', A.TAtt)}{rt('calendar', A.TCal)}{rt('handovers', A.Handovers)}{rt('reports', A.TReports)}{rt('notifications', A.Notifs)}{rt('settings', A.Settings)}
        </Route>
        <Route path="/client" element={<Guard role="client"><RoleShell links={CLIENT} /></Guard>}>
          <Route index element={<A.CDash />} />{rc('profile', A.Profile)}{rc('trainer', A.MyTrainer)}{rc('membership', A.Membership)}{rc('workout', A.MyWorkout)}{rc('diet', A.MyDiet)}
          {rc('water', A.Water)}{rc('sleep', A.Sleep)}{rc('steps', A.Steps)}{rc('weight', A.Weight)}{rc('scan', A.Scan)}{rc('calendar', A.CCal)}{rc('progress', A.Progress)}
          {rc('reports', A.CReports)}{rc('notifications', A.Notifs)}{rc('settings', A.Settings)}
        </Route>
        <Route path="/hq" element={<HqGuard><HqShell /></HqGuard>}>
          <Route index element={<A.HqDash />} />{R('profile', A.Profile)}{R('settings', A.Settings)}{R('notifications', A.Notifs)}
          {R('gyms', A.HqGyms)}{R('gyms/:id', A.HqGym)}{R('applications', A.HqApps)}{R('users', A.HqUsers)}{R('plans', A.HqPlans)}{R('features', A.HqFeatures)}{R('addons', A.HqAddons)}{R('subscriptions', A.HqSubs)}
          {R('billing', A.HqBilling)}{R('analytics', A.HqAnalytics)}{R('support', A.HqSupport)}{R('announcements', A.HqAnnounce)}{R('audit', A.HqAudit)}{R('platform-settings', A.HqSettings)}
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
