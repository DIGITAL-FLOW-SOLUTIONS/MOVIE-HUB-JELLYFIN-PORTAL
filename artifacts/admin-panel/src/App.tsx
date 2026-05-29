import { useState, useEffect, useRef, useCallback } from 'react';

const CONFIG = {
  API_KEY: '0af97090238041ca84b940b2ad800aaf',
  SERVER_URL: 'https://jellyfin.moviehub.co.ke'
};

const SUBSCRIPTION_PLANS: Record<string, {
  name: string; price: number; duration: number;
  features: string[];
  limits: { maxStreams: number; maxQuality: string; maxProfiles: number; download: boolean };
}> = {
  basic: {
    name: 'Basic', price: 299, duration: 30,
    features: ['1 Stream at a time','SD Quality (480p)','1 User Profile','Mobile Only','No Downloads'],
    limits: { maxStreams: 1, maxQuality: '480p', maxProfiles: 1, download: false }
  },
  premium: {
    name: 'Premium', price: 699, duration: 30,
    features: ['4 Streams at a time','HD Quality (1080p)','5 User Profiles','All Devices','Download Content'],
    limits: { maxStreams: 4, maxQuality: '1080p', maxProfiles: 5, download: true }
  },
  family: {
    name: 'Family', price: 1299, duration: 30,
    features: ['8 Streams at a time','4K Quality (2160p)','10 User Profiles','All Devices + TV','Download & Mobile Sync'],
    limits: { maxStreams: 8, maxQuality: '2160p', maxProfiles: 10, download: true }
  }
};

const VISITOR_KEY = 'portal_visitors';

interface VisitorRecord {
  id: string; name: string; action: string;
  timestamp: string; page: string; userAgent: string;
}

function initVisitorTracking() {
  if (!localStorage.getItem(VISITOR_KEY)) {
    localStorage.setItem(VISITOR_KEY, JSON.stringify([]));
  }
}

function trackVisitor(userId: string | null, userName: string | null, action: string, page: string) {
  initVisitorTracking();
  const visitors: VisitorRecord[] = JSON.parse(localStorage.getItem(VISITOR_KEY) || '[]');
  visitors.push({
    id: userId || 'guest',
    name: userName || 'Guest',
    action,
    timestamp: new Date().toISOString(),
    page,
    userAgent: navigator.userAgent.substring(0, 100)
  });
  if (visitors.length > 1000) visitors.splice(0, visitors.length - 1000);
  localStorage.setItem(VISITOR_KEY, JSON.stringify(visitors));
}

function getVisitorStats() {
  initVisitorTracking();
  const visitors: VisitorRecord[] = JSON.parse(localStorage.getItem(VISITOR_KEY) || '[]');
  const now = new Date();
  const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
  const monthAgo = new Date(); monthAgo.setMonth(monthAgo.getMonth() - 1);
  return {
    totalVisits: visitors.length,
    uniqueVisitors: new Set(visitors.map(v => v.id)).size,
    todayVisits: visitors.filter(v => new Date(v.timestamp).toDateString() === now.toDateString()).length,
    thisWeekVisits: visitors.filter(v => new Date(v.timestamp) > weekAgo).length,
    thisMonthVisits: visitors.filter(v => new Date(v.timestamp) > monthAgo).length
  };
}

function getRecentVisits(limit = 50): VisitorRecord[] {
  initVisitorTracking();
  const visitors: VisitorRecord[] = JSON.parse(localStorage.getItem(VISITOR_KEY) || '[]');
  return visitors.slice(-limit).reverse();
}

function exportVisitorData(showNotification: (m: string, t?: string) => void) {
  const visitors: VisitorRecord[] = JSON.parse(localStorage.getItem(VISITOR_KEY) || '[]');
  const csv = 'Timestamp,User ID,User Name,Action,Page,User Agent\n' +
    visitors.map(v =>
      `"${v.timestamp}","${v.id}","${v.name}","${v.action}","${v.page}","${v.userAgent}"`
    ).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `portal_visitors_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  showNotification('Visitor data exported to CSV', 'success');
}

interface User {
  Id: string; Name: string; Email?: string;
  Policy?: { IsAdministrator?: boolean; IsDisabled?: boolean; IsHidden?: boolean; MaxStreamCount?: number; MaxActiveSessions?: number };
  LastActivityDate?: string; LastLoginDate?: string;
}

interface Session {
  Id: string; UserName?: string; UserId?: string; IsActive?: boolean;
  NowPlayingItem?: { Name: string; Type: string; RunTimeTicks?: number };
  DeviceName?: string; DeviceId?: string; Client?: string; LastActivityDate?: string;
  PlayState?: { PositionTicks?: number };
}

interface Subscription {
  planId: string; planName: string; price: number;
  purchaseDate: string; expiryDate: string; status: string;
  daysRemaining?: number; isActive?: boolean; isExpired?: boolean;
  assignedByAdmin?: boolean;
}

interface Payment {
  id: string; userId: string; planId: string; amount: number;
  date: string; type: string; status: string;
}

interface AppState {
  currentUser: User | null;
  isAdmin: boolean;
  currentPage: string;
  authToken: string | null;
  subscriptions: Record<string, Subscription>;
  paymentHistory: Payment[];
}

function getStoredSubscriptions(): Record<string, Subscription> {
  try { return JSON.parse(localStorage.getItem('subscriptions') || '{}'); } catch { return {}; }
}
function getStoredPayments(): Payment[] {
  try { return JSON.parse(localStorage.getItem('paymentHistory') || '[]'); } catch { return []; }
}

function getCurrentSubscription(userId: string, subscriptions: Record<string, Subscription>) {
  const sub = subscriptions[userId];
  if (!sub) return null;
  const expiryDate = new Date(sub.expiryDate);
  const now = new Date();
  const daysRemaining = Math.ceil((expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  const isActive = expiryDate > now;
  return { ...sub, daysRemaining: daysRemaining > 0 ? daysRemaining : 0, isActive, isExpired: !isActive };
}

function formatDuration(ticks: number) {
  if (!ticks) return '0:00';
  const seconds = Math.floor(ticks / 10000000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2,'0')}:${secs.toString().padStart(2,'0')}`;
  return `${minutes}:${secs.toString().padStart(2,'0')}`;
}

export default function App() {
  const [appState, setAppState] = useState<AppState>({
    currentUser: null,
    isAdmin: false,
    currentPage: 'landing',
    authToken: localStorage.getItem('jellyfin_token'),
    subscriptions: getStoredSubscriptions(),
    paymentHistory: getStoredPayments()
  });
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<{id: number; msg: string; type: string}[]>([]);
  const [mpesaModal, setMpesaModal] = useState<{open: boolean; planId: string; action: string; step: string; phone: string}>({
    open: false, planId: '', action: '', step: 'form', phone: '2547'
  });
  const [banners, setBanners] = useState<string[]>([]);
  const [activeBanner, setActiveBanner] = useState(0);
  const notifId = useRef(0);

  const showNotification = useCallback((msg: string, type = 'info') => {
    const id = ++notifId.current;
    setNotifications(n => [...n, { id, msg, type }]);
    setTimeout(() => setNotifications(n => n.filter(x => x.id !== id)), 5000);
  }, []);

  async function jellyfinRequest(endpoint: string, options: RequestInit = {}) {
    const url = `${CONFIG.SERVER_URL}${endpoint}`;
    const headers: Record<string,string> = {
      'X-Emby-Token': appState.authToken || CONFIG.API_KEY,
      'Accept': 'application/json',
      'Content-Type': 'application/json'
    };
    const res = await fetch(url, { headers, ...options });
    if (res.status === 401) {
      localStorage.removeItem('jellyfin_token');
      setAppState(s => ({ ...s, authToken: null, currentUser: null, isAdmin: false }));
      setPage('login');
      throw new Error('Authentication expired');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    return res.json();
  }

  async function checkAuth(token: string) {
    try {
      const res = await fetch(`${CONFIG.SERVER_URL}/Users/Me`, {
        headers: { 'X-Emby-Token': token, 'Accept': 'application/json' }
      });
      if (res.ok) {
        const user = await res.json();
        if (user?.Id) {
          setAppState(s => ({ ...s, currentUser: user, isAdmin: user.Policy?.IsAdministrator || false }));
          return user;
        }
      }
    } catch {}
    localStorage.removeItem('jellyfin_token');
    return null;
  }

  useEffect(() => {
    initVisitorTracking();
    trackVisitor(null, null, 'anonymous_visit', 'landing');
    const token = localStorage.getItem('jellyfin_token');
    if (token) {
      checkAuth(token).then(user => {
        if (user) {
          trackVisitor(user.Id, user.Name, 'login', 'landing');
          if (user.Policy?.IsAdministrator) {
            setPage('dashboard');
          } else {
            setPage('subscription');
          }
        }
      });
    }
    loadBanners();
  }, []);

  useEffect(() => {
    if (appState.isAdmin) {
      const interval = setInterval(() => {
        if (['dashboard','activity','clients','subscriptions'].includes(appState.currentPage)) {
          setPage(appState.currentPage);
        }
      }, 30000);
      return () => clearInterval(interval);
    }
  }, [appState.isAdmin, appState.currentPage]);

  useEffect(() => {
    if (banners.length <= 1) return;
    const interval = setInterval(() => {
      setActiveBanner(i => (i + 1) % banners.length);
    }, 8000);
    return () => clearInterval(interval);
  }, [banners]);

  async function loadBanners() {
    try {
      const params = new URLSearchParams({
        Limit: '15', IncludeItemTypes: 'Movie,Series', SortBy: 'Random',
        Recursive: 'true', ImageTypeLimit: '1', EnableImageTypes: 'Backdrop,Primary',
        Fields: 'BackdropImageTags,PrimaryImageAspectRatio'
      });
      const res = await fetch(`${CONFIG.SERVER_URL}/Items?${params}`, {
        headers: { 'X-Emby-Token': CONFIG.API_KEY, 'Accept': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        const items = (data.Items || []).filter((i: any) => i.BackdropImageTags?.length > 0);
        if (items.length > 0) {
          const shuffled = [...items].sort(() => Math.random() - 0.5).slice(0, 5);
          setBanners(shuffled.map((item: any) =>
            `${CONFIG.SERVER_URL}/Items/${item.Id}/Images/Backdrop?maxWidth=1920&quality=90&tag=${item.BackdropImageTags[0]}`
          ));
          return;
        }
      }
    } catch {}
    setBanners([
      'https://images.unsplash.com/photo-1536440136628-849c177e76a1?auto=format&fit=crop&w=1920&q=80',
      'https://images.unsplash.com/photo-1489599809516-9827b6d1cf13?auto=format&fit=crop&w=1920&q=80',
      'https://images.unsplash.com/photo-1571003123894-1f0594d2b5d9?auto=format&fit=crop&w=1920&q=80'
    ]);
  }

  function setPage(page: string) {
    setAppState(s => ({ ...s, currentPage: page }));
  }

  function navigate(page: string) {
    setAppState(s => ({
      ...s, currentPage: page,
      subscriptions: getStoredSubscriptions(),
      paymentHistory: getStoredPayments()
    }));
  }

  function redirectToJellyfin() {
    const userToken = appState.authToken || localStorage.getItem('jellyfin_token');
    const jellyfinUrl = CONFIG.SERVER_URL;
    if (!userToken) {
      showNotification('Please login first', 'error');
      navigate('login');
      return;
    }
    const newTab = window.open(jellyfinUrl, '_blank');
    if (!newTab) {
      showNotification('Opening Jellyfin in new tab...', 'info');
      setTimeout(() => { window.location.href = jellyfinUrl; }, 1000);
    } else {
      showNotification('Opening Jellyfin...', 'success');
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const form = e.target as HTMLFormElement;
    const username = (form.querySelector('#username') as HTMLInputElement).value;
    const password = (form.querySelector('#password') as HTMLInputElement).value;
    try {
      const res = await fetch(`${CONFIG.SERVER_URL}/Users/AuthenticateByName`, {
        method: 'POST',
        headers: {
          'X-Emby-Authorization': 'MediaBrowser Client="Jellyfin Portal", Device="Browser", DeviceId="portal-web", Version="1.0.0"',
          'Content-Type': 'application/json', 'Accept': 'application/json'
        },
        body: JSON.stringify({ Username: username, Pw: password })
      });
      if (!res.ok) throw new Error(`Authentication failed: ${res.status}`);
      const data = await res.json();
      if (data.User && data.AccessToken) {
        localStorage.setItem('jellyfin_token', data.AccessToken);
        setAppState(s => ({ ...s, authToken: data.AccessToken, currentUser: data.User, isAdmin: data.User.Policy?.IsAdministrator || false }));
        trackVisitor(data.User.Id, data.User.Name, 'login', 'login');
        showNotification('Login successful!', 'success');
        navigate(data.User.Policy?.IsAdministrator ? 'dashboard' : 'subscription');
      }
    } catch {
      showNotification('Login failed. Please check your credentials.', 'error');
    }
    setLoading(false);
  }

  function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    showNotification('Registration would create a Jellyfin user', 'info');
    navigate('login');
  }

  function logout() {
    localStorage.removeItem('jellyfin_token');
    setAppState(s => ({ ...s, authToken: null, currentUser: null, isAdmin: false, currentPage: 'landing' }));
    showNotification('Logged out successfully', 'success');
  }

  function purchaseSubscription(userId: string, planId: string): boolean {
    const plan = SUBSCRIPTION_PLANS[planId];
    if (!plan) return false;
    const now = new Date();
    const expiryDate = new Date(now);
    expiryDate.setDate(expiryDate.getDate() + plan.duration);
    const subs = getStoredSubscriptions();
    subs[userId] = { planId, planName: plan.name, price: plan.price, purchaseDate: now.toISOString(), expiryDate: expiryDate.toISOString(), status: 'active' };
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    const payments = getStoredPayments();
    payments.push({ id: `MPESA${Date.now()}`, userId, planId, amount: plan.price, date: now.toISOString(), type: 'purchase', status: 'completed' });
    localStorage.setItem('paymentHistory', JSON.stringify(payments));
    setAppState(s => ({ ...s, subscriptions: subs, paymentHistory: payments }));
    return true;
  }

  function renewSubscription(userId: string): boolean {
    const subs = getStoredSubscriptions();
    const sub = subs[userId];
    if (!sub) return false;
    const plan = SUBSCRIPTION_PLANS[sub.planId];
    if (!plan) return false;
    const currentExpiry = new Date(sub.expiryDate);
    const now = new Date();
    const baseDate = currentExpiry > now ? currentExpiry : now;
    const newExpiry = new Date(baseDate);
    newExpiry.setDate(newExpiry.getDate() + plan.duration);
    subs[userId].expiryDate = newExpiry.toISOString();
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    const payments = getStoredPayments();
    payments.push({ id: `MPESA${Date.now()}`, userId, planId: sub.planId, amount: plan.price, date: new Date().toISOString(), type: 'renewal', status: 'completed' });
    localStorage.setItem('paymentHistory', JSON.stringify(payments));
    setAppState(s => ({ ...s, subscriptions: subs, paymentHistory: payments }));
    return true;
  }

  function upgradeSubscription(userId: string, planId: string): boolean {
    const plan = SUBSCRIPTION_PLANS[planId];
    if (!plan) return false;
    const now = new Date();
    const expiryDate = new Date(now);
    expiryDate.setDate(expiryDate.getDate() + plan.duration);
    const subs = getStoredSubscriptions();
    subs[userId] = { planId, planName: plan.name, price: plan.price, purchaseDate: now.toISOString(), expiryDate: expiryDate.toISOString(), status: 'active' };
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    const payments = getStoredPayments();
    payments.push({ id: `MPESA${Date.now()}`, userId, planId, amount: plan.price, date: now.toISOString(), type: 'upgrade', status: 'completed' });
    localStorage.setItem('paymentHistory', JSON.stringify(payments));
    setAppState(s => ({ ...s, subscriptions: subs, paymentHistory: payments }));
    return true;
  }

  function showMpesaPayment(planId: string, action: string) {
    setMpesaModal({ open: true, planId, action, step: 'form', phone: '2547' });
  }

  function processMpesaPayment() {
    if (!mpesaModal.phone || mpesaModal.phone.length < 12) {
      showNotification('Please enter a valid M-Pesa phone number', 'error');
      return;
    }
    setMpesaModal(m => ({ ...m, step: 'processing' }));
    setTimeout(() => {
      const userId = appState.currentUser?.Id;
      if (!userId) { setMpesaModal(m => ({ ...m, step: 'failed' })); return; }
      let success = false;
      if (mpesaModal.action === 'purchase') success = purchaseSubscription(userId, mpesaModal.planId);
      else if (mpesaModal.action === 'renew') success = renewSubscription(userId);
      else if (mpesaModal.action === 'upgrade') success = upgradeSubscription(userId, mpesaModal.planId);
      setMpesaModal(m => ({ ...m, step: success ? 'success' : 'failed' }));
      if (success) showNotification('Payment completed successfully!', 'success');
    }, 3000);
  }

  const page = appState.currentPage;
  const { currentUser, isAdmin, subscriptions, paymentHistory } = appState;

  return (
    <div>
      {/* Banner */}
      <div className="banner-container">
        <div className="banner-overlay" />
        {banners.map((url, i) => (
          <div key={i} className={`banner-slide${i === activeBanner ? ' active' : ''}`} style={{ backgroundImage: `url(${url})` }} />
        ))}
      </div>

      {/* M-Pesa Modal */}
      <div className={`mpesa-modal${mpesaModal.open ? ' active' : ''}`}>
        <div className="mpesa-box">
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
            <h2><i className="fas fa-mobile-alt" /> M-Pesa Payment</h2>
            <button onClick={() => setMpesaModal(m => ({ ...m, open: false, step: 'form' }))}
              style={{ background:'none', border:'none', color:'var(--text-secondary)', fontSize:'1.5rem', cursor:'pointer' }}>&times;</button>
          </div>
          <MpesaContent
            modal={mpesaModal}
            onPhoneChange={phone => setMpesaModal(m => ({ ...m, phone }))}
            onProcess={processMpesaPayment}
            onClose={() => { setMpesaModal(m => ({ ...m, open: false, step: 'form' })); navigate('subscription'); }}
          />
        </div>
      </div>

      {/* Header */}
      <header className="header">
        <div className="logo" onClick={() => navigate('landing')}>
          <i className="fas fa-play-circle" />
          <span>Jellyfin Portal</span>
        </div>
        <nav className="nav-links">
          {currentUser ? (
            isAdmin ? (
              <>
                <a className={page === 'dashboard' ? 'active' : ''} onClick={() => navigate('dashboard')}><i className="fas fa-tachometer-alt" /> Dashboard</a>
                <a className={page === 'clients' ? 'active' : ''} onClick={() => navigate('clients')}><i className="fas fa-users" /> Clients</a>
                <a className={page === 'activity' ? 'active' : ''} onClick={() => navigate('activity')}><i className="fas fa-broadcast-tower" /> Live Activity</a>
                <a className={page === 'subscriptions' ? 'active' : ''} onClick={() => navigate('subscriptions')}><i className="fas fa-credit-card" /> Subscriptions</a>
                <a className={page === 'payments' ? 'active' : ''} onClick={() => navigate('payments')}><i className="fas fa-money-bill-wave" /> Payments</a>
                <a className={page === 'analytics' ? 'active' : ''} onClick={() => navigate('analytics')}><i className="fas fa-chart-line" /> Analytics</a>
              </>
            ) : (
              <>
                <a className={page === 'browse' ? 'active' : ''} onClick={() => navigate('browse')}><i className="fas fa-compass" /> Browse</a>
                <a className={page === 'subscription' ? 'active' : ''} onClick={() => navigate('subscription')}><i className="fas fa-crown" /> My Subscription</a>
                <a className={page === 'pricing' ? 'active' : ''} onClick={() => navigate('pricing')}><i className="fas fa-tag" /> Upgrade Plan</a>
                <a className={page === 'history' ? 'active' : ''} onClick={() => navigate('history')}><i className="fas fa-history" /> Payment History</a>
              </>
            )
          ) : (
            <>
              <a className={page === 'landing' ? 'active' : ''} onClick={() => navigate('landing')}><i className="fas fa-home" /> Home</a>
              <a className={page === 'pricing' ? 'active' : ''} onClick={() => navigate('pricing')}><i className="fas fa-tag" /> Pricing</a>
              <a className={page === 'login' ? 'active' : ''} onClick={() => navigate('login')}><i className="fas fa-sign-in-alt" /> Login</a>
              <a className="signup-btn" onClick={() => navigate('register')}><i className="fas fa-user-plus" /> Sign Up Free</a>
            </>
          )}
        </nav>
        <div className="user-menu">
          {currentUser && (
            <>
              <div className="user-avatar" onClick={() => navigate('profile')} title={currentUser.Name}>
                {currentUser.Name?.charAt(0).toUpperCase() || 'U'}
              </div>
              <a href="#" onClick={e => { e.preventDefault(); logout(); }} style={{ color:'var(--danger)', textDecoration:'none' }}>
                <i className="fas fa-sign-out-alt" /> Logout
              </a>
            </>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="main-content">
        {loading && (
          <div style={{ textAlign:'center', padding:'2rem' }}>
            <i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} />
            <p style={{ marginTop:'1rem' }}>Loading...</p>
          </div>
        )}
        {!loading && (
          <PageContent
            page={page}
            appState={appState}
            navigate={navigate}
            setPage={setPage}
            setLoading={setLoading}
            showNotification={showNotification}
            jellyfinRequest={jellyfinRequest}
            showMpesaPayment={showMpesaPayment}
            redirectToJellyfin={redirectToJellyfin}
            setAppState={setAppState}
            handleLogin={handleLogin}
            handleRegister={handleRegister}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="footer">
        <div className="logo" style={{ fontSize:'1.5rem', marginBottom:'1rem', display:'inline-flex' }}>
          <i className="fas fa-play-circle" />
          <span style={{ marginLeft:12 }}>Jellyfin Streaming</span>
        </div>
        <p>Your personal streaming service &copy; 2024. All rights reserved.</p>
        <p style={{ marginTop:'1rem', fontSize:'0.9rem', color:'var(--text-secondary)' }}>
          <i className="fas fa-server" /> Powered by Jellyfin Server
        </p>
      </footer>

      {/* Notifications */}
      {notifications.map(n => (
        <div key={n.id} className="notification">
          <div style={{ display:'flex', alignItems:'center', gap:'1rem' }}>
            <i className={`fas fa-${n.type==='success'?'check-circle':n.type==='error'?'exclamation-circle':n.type==='warning'?'exclamation-triangle':'info-circle'}`}
              style={{ color: n.type==='success'?'var(--success)':n.type==='error'?'var(--danger)':n.type==='warning'?'var(--warning)':'var(--primary)' }} />
            <div>{n.msg}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function MpesaContent({ modal, onPhoneChange, onProcess, onClose }: {
  modal: { step: string; planId: string; phone: string; action: string };
  onPhoneChange: (p: string) => void; onProcess: () => void; onClose: () => void;
}) {
  const plan = SUBSCRIPTION_PLANS[modal.planId];
  if (!plan) return null;
  if (modal.step === 'processing') return (
    <div style={{ textAlign:'center', padding:'2rem' }}>
      <div style={{ fontSize:'4rem', color:'#4CAF50', marginBottom:'1rem' }}><i className="fas fa-spinner fa-spin" /></div>
      <h3>Processing Payment...</h3>
      <p>Check your phone for M-Pesa prompt</p>
      <p style={{ color:'var(--text-secondary)', fontSize:'0.9rem', marginTop:'1rem' }}>
        <i className="fas fa-mobile-alt" /> Sending request to {modal.phone}
      </p>
    </div>
  );
  if (modal.step === 'success') return (
    <div style={{ textAlign:'center', padding:'2rem' }}>
      <div style={{ fontSize:'4rem', color:'#4CAF50', marginBottom:'1rem' }}><i className="fas fa-check-circle" /></div>
      <h3>Payment Successful!</h3>
      <p>Your subscription has been activated</p>
      <div style={{ background:'rgba(76,175,80,0.1)', padding:'1rem', borderRadius:8, margin:'2rem 0' }}>
        <p style={{ margin:0 }}><strong>Transaction ID:</strong> MPESA{Date.now()}</p>
        <p style={{ margin:'0.5rem 0 0 0' }}><strong>Amount:</strong> KSh {plan.price.toLocaleString()}</p>
      </div>
      <button className="btn btn-primary" style={{ width:'100%' }} onClick={onClose}>
        <i className="fas fa-eye" /> View Subscription
      </button>
    </div>
  );
  if (modal.step === 'failed') return (
    <div style={{ textAlign:'center', padding:'2rem' }}>
      <div style={{ fontSize:'4rem', color:'var(--danger)', marginBottom:'1rem' }}><i className="fas fa-times-circle" /></div>
      <h3>Payment Failed</h3>
      <p>Please try again or contact support</p>
      <button className="btn btn-secondary" style={{ width:'100%', marginTop:'1rem' }} onClick={() => onPhoneChange('2547')}>
        Try Again
      </button>
    </div>
  );
  return (
    <div>
      <div style={{ textAlign:'center', marginBottom:'2rem' }}>
        <div style={{ fontSize:'3rem', color:'#00a4dc' }}><i className="fas fa-mobile-alt" /></div>
        <h3>Pay with M-Pesa</h3>
        <p>Complete payment for {plan.name} Plan</p>
      </div>
      <div style={{ background:'rgba(255,255,255,0.05)', padding:'1.5rem', borderRadius:10, marginBottom:'2rem' }}>
        <div style={{ display:'flex', justifyContent:'space-between', marginBottom:'0.5rem' }}>
          <span>Plan:</span><strong>{plan.name}</strong>
        </div>
        <div style={{ display:'flex', justifyContent:'space-between', marginBottom:'0.5rem' }}>
          <span>Amount:</span><strong>KSh {plan.price.toLocaleString()}</strong>
        </div>
        <div style={{ display:'flex', justifyContent:'space-between' }}>
          <span>Duration:</span><strong>{plan.duration} days</strong>
        </div>
      </div>
      <div className="form-group">
        <label htmlFor="mpesaPhone">M-Pesa Phone Number</label>
        <input type="tel" id="mpesaPhone" className="form-control" placeholder="07XX XXX XXX"
          value={modal.phone} maxLength={12} onChange={e => onPhoneChange(e.target.value)} />
      </div>
      <div style={{ margin:'2rem 0' }}>
        <button className="btn btn-success" style={{ width:'100%' }} onClick={onProcess}>
          <i className="fas fa-paper-plane" /> Send Payment Request
        </button>
      </div>
      <div style={{ textAlign:'center', color:'var(--text-secondary)', fontSize:'0.9rem' }}>
        <p><i className="fas fa-info-circle" /> You will receive an M-Pesa prompt on your phone</p>
      </div>
    </div>
  );
}

function PageContent({ page, appState, navigate, setPage, setLoading, showNotification, jellyfinRequest, showMpesaPayment, redirectToJellyfin, setAppState, handleLogin, handleRegister }: {
  page: string; appState: AppState; navigate: (p:string)=>void; setPage: (p:string)=>void;
  setLoading: (v:boolean)=>void; showNotification: (m:string,t?:string)=>void;
  jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>; showMpesaPayment: (p:string,a:string)=>void;
  redirectToJellyfin: ()=>void;
  setAppState: React.Dispatch<React.SetStateAction<AppState>>;
  handleLogin: (e:React.FormEvent)=>void; handleRegister: (e:React.FormEvent)=>void;
}) {
  const { currentUser, isAdmin, subscriptions, paymentHistory } = appState;

  switch (page) {
    case 'landing': return <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'login': return <LoginPage onSubmit={handleLogin} navigate={navigate} />;
    case 'register': return <RegisterPage onSubmit={handleRegister} navigate={navigate} />;
    case 'pricing': return <PricingPage currentUser={currentUser} subscriptions={subscriptions} navigate={navigate} showMpesaPayment={showMpesaPayment} />;
    case 'subscription': return currentUser
      ? <SubscriptionPage currentUser={currentUser} subscriptions={subscriptions} navigate={navigate} showMpesaPayment={showMpesaPayment} />
      : <LoginPage onSubmit={handleLogin} navigate={navigate} />;
    case 'history': return currentUser
      ? <HistoryPage currentUser={currentUser} paymentHistory={paymentHistory} navigate={navigate} />
      : <LoginPage onSubmit={handleLogin} navigate={navigate} />;
    case 'browse': return currentUser
      ? <BrowsePage currentUser={currentUser} jellyfinRequest={jellyfinRequest} redirectToJellyfin={redirectToJellyfin} showNotification={showNotification} />
      : <LoginPage onSubmit={handleLogin} navigate={navigate} />;
    case 'profile': return currentUser
      ? <ProfilePage currentUser={currentUser} subscriptions={subscriptions} navigate={navigate} showNotification={showNotification} jellyfinRequest={jellyfinRequest} />
      : <LoginPage onSubmit={handleLogin} navigate={navigate} />;
    case 'dashboard': return isAdmin
      ? <DashboardPage jellyfinRequest={jellyfinRequest} subscriptions={subscriptions} paymentHistory={paymentHistory} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'clients': return isAdmin
      ? <ClientsPage jellyfinRequest={jellyfinRequest} subscriptions={subscriptions} navigate={navigate} setPage={setPage} showNotification={showNotification} setAppState={setAppState} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'activity': return isAdmin
      ? <ActivityPage jellyfinRequest={jellyfinRequest} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'subscriptions': return isAdmin
      ? <AdminSubscriptionsPage jellyfinRequest={jellyfinRequest} subscriptions={subscriptions} navigate={navigate} setPage={setPage} showNotification={showNotification} setAppState={setAppState} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'payments': return isAdmin
      ? <AdminPaymentsPage paymentHistory={paymentHistory} showNotification={showNotification} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    case 'analytics': return isAdmin
      ? <AnalyticsPage jellyfinRequest={jellyfinRequest} subscriptions={subscriptions} showNotification={showNotification} navigate={navigate} />
      : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
    default:
      if (page.startsWith('editUser:')) {
        const userId = page.replace('editUser:', '');
        return isAdmin
          ? <EditUserPage userId={userId} jellyfinRequest={jellyfinRequest} subscriptions={subscriptions} navigate={navigate} setPage={setPage} showNotification={showNotification} setAppState={setAppState} />
          : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
      }
      if (page.startsWith('assignSub:')) {
        const userId = page.replace('assignSub:', '');
        return isAdmin
          ? <AssignSubPage userId={userId} subscriptions={subscriptions} navigate={navigate} setPage={setPage} showNotification={showNotification} setAppState={setAppState} />
          : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
      }
      if (page.startsWith('changePlan:')) {
        const userId = page.replace('changePlan:', '');
        return isAdmin
          ? <ChangePlanPage userId={userId} subscriptions={subscriptions} navigate={navigate} setPage={setPage} showNotification={showNotification} setAppState={setAppState} />
          : <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
      }
      return <LandingPage currentUser={currentUser} navigate={navigate} redirectToJellyfin={redirectToJellyfin} />;
  }
}

function LandingPage({ currentUser, navigate, redirectToJellyfin }: { currentUser: User|null; navigate: (p:string)=>void; redirectToJellyfin: ()=>void }) {
  return (
    <div>
      <div className="hero">
        <h1>Stream Without Limits</h1>
        <p>Access thousands of movies, TV shows, and music. Affordable plans starting at KSh 299/month.</p>
        <div style={{ display:'flex', gap:'1rem', justifyContent:'center', marginTop:'2rem', flexWrap:'wrap' }}>
          {currentUser ? (
            <>
              <button className="btn btn-primary" onClick={redirectToJellyfin}><i className="fas fa-play-circle" /> Start Watching</button>
              <button className="btn btn-secondary" onClick={() => navigate('subscription')}><i className="fas fa-crown" /> My Subscription</button>
            </>
          ) : (
            <>
              <button className="btn btn-primary" onClick={() => navigate('register')}><i className="fas fa-rocket" /> Start Free Trial</button>
              <button className="btn btn-secondary" onClick={() => navigate('pricing')}><i className="fas fa-tag" /> View Plans</button>
            </>
          )}
        </div>
      </div>
      <div className="features">
        {[
          { icon:'fa-tv', title:'Watch Anywhere', desc:'Stream on your phone, tablet, laptop, or TV' },
          { icon:'fa-sim-card', title:'M-Pesa Payments', desc:'Easy payments via M-Pesa' },
          { icon:'fa-download', title:'Download & Watch', desc:'Download content for offline viewing' },
          { icon:'fa-user-friends', title:'Family Sharing', desc:'Create profiles for family members' }
        ].map(f => (
          <div key={f.icon} className="feature">
            <i className={`fas ${f.icon}`} />
            <h3>{f.title}</h3>
            <p>{f.desc}</p>
          </div>
        ))}
      </div>
      {!currentUser && (
        <div style={{ textAlign:'center', padding:'4rem', background:'rgba(26,26,26,0.8)', borderRadius:15, marginTop:'4rem' }}>
          <h2>Ready to start streaming?</h2>
          <p style={{ margin:'1rem 0 2rem' }}>Choose from our affordable plans</p>
          <button className="btn btn-primary" onClick={() => navigate('pricing')} style={{ fontSize:'1.1rem', padding:'1rem 3rem' }}>
            <i className="fas fa-eye" /> View Pricing Plans
          </button>
        </div>
      )}
    </div>
  );
}

function LoginPage({ onSubmit, navigate }: { onSubmit: (e:React.FormEvent)=>void; navigate: (p:string)=>void }) {
  return (
    <div className="auth-container">
      <div className="auth-box">
        <h2 style={{ textAlign:'center', marginBottom:'2rem', background:'var(--gradient)', WebkitBackgroundClip:'text', backgroundClip:'text', color:'transparent' }}>
          Login to Jellyfin
        </h2>
        <form onSubmit={onSubmit}>
          <div className="form-group">
            <label htmlFor="username">Username</label>
            <input type="text" id="username" className="form-control" placeholder="Enter your Jellyfin username" required />
          </div>
          <div className="form-group">
            <label htmlFor="password">Password</label>
            <input type="password" id="password" className="form-control" placeholder="Enter your Jellyfin password" required />
          </div>
          <button type="submit" className="btn btn-primary" style={{ width:'100%', marginTop:'1rem' }}>
            <i className="fas fa-sign-in-alt" /> Login
          </button>
          <div style={{ textAlign:'center', marginTop:'1rem', color:'var(--text-secondary)', fontSize:'0.9rem' }}>
            Don't have an account? <a href="#" onClick={e => { e.preventDefault(); navigate('register'); }} style={{ color:'var(--primary)', textDecoration:'none' }}>Register here</a>
          </div>
        </form>
      </div>
    </div>
  );
}

function RegisterPage({ onSubmit, navigate }: { onSubmit: (e:React.FormEvent)=>void; navigate: (p:string)=>void }) {
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  return (
    <div className="auth-container">
      <div className="auth-box">
        <h2 style={{ textAlign:'center', marginBottom:'2rem', background:'var(--gradient)', WebkitBackgroundClip:'text', backgroundClip:'text', color:'transparent' }}>
          Create Account
        </h2>
        <form onSubmit={onSubmit}>
          <div className="form-group">
            <label htmlFor="regUsername">Username *</label>
            <input type="text" id="regUsername" className="form-control" placeholder="Choose a username" required />
          </div>
          <div className="form-group">
            <label htmlFor="regEmail">Email Address (Optional)</label>
            <input type="email" id="regEmail" className="form-control" placeholder="your@email.com" />
          </div>
          <div className="form-group">
            <label htmlFor="regPassword">Password *</label>
            <div className="password-input-container">
              <input type={showPw ? 'text' : 'password'} id="regPassword" className="form-control" placeholder="Create a strong password" required />
              <button type="button" className="password-toggle" onClick={() => setShowPw(v => !v)}>
                <i className={`fas fa-eye${showPw ? '-slash' : ''}`} />
              </button>
            </div>
            <small style={{ color:'var(--text-secondary)', fontSize:'0.8rem' }}>Minimum 6 characters</small>
          </div>
          <div className="form-group">
            <label htmlFor="regConfirmPassword">Confirm Password *</label>
            <div className="password-input-container">
              <input type={showConfirm ? 'text' : 'password'} id="regConfirmPassword" className="form-control" placeholder="Confirm your password" required />
              <button type="button" className="password-toggle" onClick={() => setShowConfirm(v => !v)}>
                <i className={`fas fa-eye${showConfirm ? '-slash' : ''}`} />
              </button>
            </div>
          </div>
          <div style={{ margin:'2rem 0' }}>
            <button type="submit" className="btn btn-primary" style={{ width:'100%' }}>
              <i className="fas fa-user-plus" /> Create Account
            </button>
          </div>
          <div style={{ textAlign:'center', color:'var(--text-secondary)', fontSize:'0.9rem' }}>
            Already have an account? <a href="#" onClick={e => { e.preventDefault(); navigate('login'); }} style={{ color:'var(--primary)', textDecoration:'none' }}>Login here</a>
          </div>
        </form>
      </div>
    </div>
  );
}

function PricingPage({ currentUser, subscriptions, navigate, showMpesaPayment }: {
  currentUser: User|null; subscriptions: Record<string,Subscription>; navigate: (p:string)=>void; showMpesaPayment: (p:string,a:string)=>void;
}) {
  const currentSub = currentUser ? getCurrentSubscription(currentUser.Id, subscriptions) : null;
  return (
    <div style={{ textAlign:'center', padding:'2rem 0' }}>
      <h1>Choose Your Plan</h1>
      <p style={{ color:'var(--text-secondary)', maxWidth:600, margin:'0 auto 3rem' }}>
        Affordable streaming plans. Cancel anytime. All plans include access to our entire library.
      </p>
      <div className="pricing-grid">
        {Object.entries(SUBSCRIPTION_PLANS).map(([planId, plan]) => {
          const isCurrentPlan = currentSub?.planId === planId;
          const isFeatured = planId === 'premium';
          return (
            <div key={planId} className={`pricing-card${isFeatured ? ' featured' : ''}`}>
              {isCurrentPlan ? (
                <div className="plan-badge" style={{ background:'var(--success)' }}><i className="fas fa-check-circle" /> Current Plan</div>
              ) : isFeatured ? (
                <div className="plan-badge"><i className="fas fa-star" /> Most Popular</div>
              ) : null}
              <h3 style={{ marginBottom:'1rem' }}>{plan.name}</h3>
              <div style={{ fontSize:'3rem', fontWeight:'bold', margin:'1.5rem 0', background:'var(--gradient)', WebkitBackgroundClip:'text', backgroundClip:'text', color:'transparent' }}>
                KSh {plan.price}
                <div style={{ fontSize:'1rem', color:'var(--text-secondary)', fontWeight:'normal' }}>per month</div>
              </div>
              <ul style={{ textAlign:'left', margin:'2rem 0', listStyle:'none', padding:0 }}>
                {plan.features.map(f => (
                  <li key={f} style={{ marginBottom:'1rem', paddingLeft:'1.5rem', position:'relative' }}>
                    <i className="fas fa-check" style={{ color:'var(--success)', position:'absolute', left:0 }} />
                    {f}
                  </li>
                ))}
              </ul>
              {currentUser ? (
                isCurrentPlan ? (
                  <button className="btn btn-success" style={{ width:'100%' }} onClick={() => showMpesaPayment(planId, 'renew')}>
                    <i className="fas fa-sync-alt" /> Renew Now
                  </button>
                ) : (
                  <button className="btn btn-primary" style={{ width:'100%' }} onClick={() => showMpesaPayment(planId, currentSub ? 'upgrade' : 'purchase')}>
                    {currentSub ? 'Upgrade Now' : 'Subscribe Now'}
                  </button>
                )
              ) : (
                <button className="btn btn-primary" style={{ width:'100%' }} onClick={() => navigate('register')}>
                  <i className="fas fa-user-plus" /> Sign Up to Subscribe
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop:'4rem', padding:'2rem', background:'rgba(26,26,26,0.5)', borderRadius:15 }}>
        <h3><i className="fas fa-mobile-alt" /> Easy M-Pesa Payments</h3>
        <p style={{ color:'var(--text-secondary)', margin:'1rem 0' }}>Pay instantly via M-Pesa. You'll receive a prompt on your phone to complete payment.</p>
        <div style={{ display:'flex', justifyContent:'center', gap:'2rem', marginTop:'2rem', flexWrap:'wrap' }}>
          {[
            { icon:'fa-bolt', color:'#00a4dc', label:'Instant Activation' },
            { icon:'fa-shield-alt', color:'#4CAF50', label:'Secure Payment' },
            { icon:'fa-sync-alt', color:'#9d4edd', label:'Auto Renewal' }
          ].map(item => (
            <div key={item.label} style={{ textAlign:'center' }}>
              <div style={{ fontSize:'2rem', color: item.color }}><i className={`fas ${item.icon}`} /></div>
              <div style={{ fontWeight:600 }}>{item.label}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function SubscriptionPage({ currentUser, subscriptions, navigate, showMpesaPayment }: {
  currentUser: User; subscriptions: Record<string,Subscription>; navigate: (p:string)=>void; showMpesaPayment: (p:string,a:string)=>void;
}) {
  const subscription = getCurrentSubscription(currentUser.Id, subscriptions);
  return (
    <div>
      <h1>My Subscription</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>Manage your streaming plan</p>
      {subscription ? (
        <div className="subscription-status">
          <div className="status-card">
            <div>
              <h3 style={{ marginBottom:'0.5rem' }}>{subscription.planName} Plan</h3>
              <p style={{ color:'var(--text-secondary)', marginBottom:'0.5rem' }}>
                <i className="fas fa-calendar" /> Purchased: {new Date(subscription.purchaseDate).toLocaleDateString()}
              </p>
              <p style={{ color:'var(--text-secondary)' }}>
                <i className="fas fa-clock" /> Expires: {new Date(subscription.expiryDate).toLocaleDateString()}
              </p>
            </div>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontSize:'2.5rem', fontWeight:'bold', background:'var(--gradient)', WebkitBackgroundClip:'text', backgroundClip:'text', color:'transparent' }}>
                KSh {subscription.price}
              </div>
              <span className={`badge ${subscription.isActive ? 'badge-success' : 'badge-danger'}`} style={{ marginTop:'0.5rem', display:'inline-block' }}>
                {subscription.isActive ? `Active • ${subscription.daysRemaining} days left` : 'Expired'}
              </span>
            </div>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:'1rem', margin:'2rem 0' }}>
            {SUBSCRIPTION_PLANS[subscription.planId]?.features.map(f => (
              <div key={f} style={{ background:'rgba(255,255,255,0.05)', padding:'1rem', borderRadius:8 }}>
                <i className="fas fa-check" style={{ color:'var(--success)', marginRight:'0.5rem' }} />{f}
              </div>
            ))}
          </div>
          <div style={{ display:'flex', gap:'1rem', marginTop:'2rem', flexWrap:'wrap' }}>
            <button className="btn btn-success" onClick={() => showMpesaPayment(subscription.planId, 'renew')}>
              <i className="fas fa-sync-alt" /> Renew Subscription
            </button>
            <button className="btn btn-warning" onClick={() => navigate('pricing')}>
              <i className="fas fa-arrow-up" /> Upgrade Plan
            </button>
            <button className="btn btn-secondary" onClick={() => navigate('history')}>
              <i className="fas fa-history" /> Payment History
            </button>
          </div>
        </div>
      ) : (
        <div style={{ textAlign:'center', padding:'4rem', background:'rgba(26,26,26,0.5)', borderRadius:15 }}>
          <div style={{ fontSize:'4rem', color:'var(--warning)', marginBottom:'1rem' }}><i className="fas fa-crown" /></div>
          <h2>No Active Subscription</h2>
          <p style={{ margin:'1rem 0 2rem', color:'var(--text-secondary)' }}>
            You don't have an active subscription. Choose a plan to start streaming.
          </p>
          <button className="btn btn-primary" onClick={() => navigate('pricing')} style={{ fontSize:'1.1rem', padding:'1rem 3rem' }}>
            <i className="fas fa-eye" /> View Plans & Subscribe
          </button>
        </div>
      )}
    </div>
  );
}

function HistoryPage({ currentUser, paymentHistory, navigate }: { currentUser: User; paymentHistory: Payment[]; navigate: (p:string)=>void }) {
  const userPayments = paymentHistory.filter(p => p.userId === currentUser.Id);
  return (
    <div>
      <h1>Payment History</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>Your M-Pesa transaction history</p>
      {userPayments.length > 0 ? (
        <>
          <div className="table-container">
            <table className="data-table">
              <thead><tr>
                <th>Date</th><th>Transaction ID</th><th>Plan</th><th>Amount</th><th>Type</th><th>Status</th>
              </tr></thead>
              <tbody>
                {[...userPayments].reverse().map(p => (
                  <tr key={p.id}>
                    <td>{new Date(p.date).toLocaleString()}</td>
                    <td><code>{p.id}</code></td>
                    <td>{SUBSCRIPTION_PLANS[p.planId]?.name || p.planId}</td>
                    <td><strong>KSh {p.amount.toLocaleString()}</strong></td>
                    <td><span className={`badge ${p.type==='renewal'?'badge-info':p.type==='upgrade'?'badge-warning':'badge-success'}`}>{p.type||'purchase'}</span></td>
                    <td><span className="badge badge-success"><i className="fas fa-check-circle" /> {p.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ textAlign:'center', marginTop:'2rem', padding:'1.5rem', background:'rgba(26,26,26,0.5)', borderRadius:10 }}>
            <h3>Total Spent: KSh {userPayments.reduce((s,p) => s+p.amount, 0).toLocaleString()}</h3>
          </div>
        </>
      ) : (
        <div style={{ textAlign:'center', padding:'4rem' }}>
          <div style={{ fontSize:'4rem', color:'var(--text-secondary)', marginBottom:'1rem' }}><i className="fas fa-receipt" /></div>
          <h2>No Payment History</h2>
          <p style={{ margin:'1rem 0 2rem', color:'var(--text-secondary)' }}>You haven't made any payments yet.</p>
          <button className="btn btn-primary" onClick={() => navigate('pricing')}><i className="fas fa-tag" /> View Plans</button>
        </div>
      )}
    </div>
  );
}

function BrowsePage({ currentUser, jellyfinRequest, redirectToJellyfin, showNotification }: {
  currentUser: User; jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>;
  redirectToJellyfin: ()=>void; showNotification: (m:string,t?:string)=>void;
}) {
  const [section, setSection] = useState('continue');
  const [items, setItems] = useState<any[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [error, setError] = useState('');

  const loadSection = async (s: string) => {
    setSection(s); setLoadingItems(true); setError(''); setItems([]);
    try {
      let data: any[] = [];
      const base = `/Users/${currentUser.Id}/Items`;
      if (s === 'continue') {
        const params = new URLSearchParams({ Limit:'20', Fields:'PrimaryImageAspectRatio,MediaSources,BasicSyncInfo,UserData', ImageTypeLimit:'1', EnableImageTypes:'Primary,Backdrop,Thumb', MediaTypes:'Video', Recursive:'true', SortBy:'DatePlayed', SortOrder:'Descending', Filters:'IsPlayed' });
        const r = await jellyfinRequest(`${base}?${params}`);
        data = r.Items || [];
      } else if (s === 'new') {
        const params = new URLSearchParams({ Limit:'20', IncludeItemTypes:'Movie,Series', Recursive:'true', SortBy:'DateCreated', SortOrder:'Descending', Fields:'PrimaryImageAspectRatio,MediaSources,BasicSyncInfo', ImageTypeLimit:'1', EnableImageTypes:'Primary,Backdrop,Thumb' });
        const r = await jellyfinRequest(`${base}/Latest?${params}`);
        data = r || [];
      } else if (s === 'movies') {
        const params = new URLSearchParams({ IncludeItemTypes:'Movie', Recursive:'true', SortBy:'SortName', Fields:'PrimaryImageAspectRatio,CommunityRating', ImageTypeLimit:'1', EnableImageTypes:'Primary', Limit:'40' });
        const r = await jellyfinRequest(`${base}?${params}`);
        data = r.Items || [];
      } else if (s === 'series') {
        const params = new URLSearchParams({ IncludeItemTypes:'Series', Recursive:'true', SortBy:'SortName', Fields:'PrimaryImageAspectRatio,CommunityRating', ImageTypeLimit:'1', EnableImageTypes:'Primary', Limit:'40' });
        const r = await jellyfinRequest(`${base}?${params}`);
        data = r.Items || [];
      }
      setItems(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load content');
      showNotification('Failed to load content', 'error');
    }
    setLoadingItems(false);
  };

  useEffect(() => { loadSection('continue'); }, []);

  const sectionTitles: Record<string,string> = { continue:'Continue Watching', new:'New Arrivals', movies:'Movies', series:'TV Series' };
  const sectionIcons: Record<string,string> = { continue:'fa-play-circle', new:'fa-star', movies:'fa-film', series:'fa-tv' };
  const emptyMessages: Record<string,string> = { continue:"You haven't watched anything yet. Start exploring!", new:'No new content available', movies:'No movies found', series:'No TV series found' };

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <h1>Browse Content</h1>
        <a href={CONFIG.SERVER_URL} target="_blank" rel="noreferrer" className="btn btn-secondary">
          <i className="fas fa-external-link-alt" /> Open Full Jellyfin
        </a>
      </div>
      <div style={{ display:'flex', gap:'1rem', marginBottom:'2rem', flexWrap:'wrap' }}>
        {Object.entries(sectionTitles).map(([key, title]) => (
          <button key={key} className={`btn ${section===key?'btn-primary':'btn-secondary'}`} onClick={() => loadSection(key)}>
            <i className={`fas ${sectionIcons[key]}`} /> {title}
          </button>
        ))}
      </div>
      <div>
        {loadingItems ? (
          <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>
        ) : error ? (
          <div style={{ textAlign:'center', padding:'4rem' }}>
            <div style={{ fontSize:'4rem', color:'var(--danger)', marginBottom:'1rem' }}><i className="fas fa-exclamation-triangle" /></div>
            <h3>Failed to Load</h3>
            <p style={{ color:'var(--text-secondary)', margin:'1rem 0 2rem' }}>{error}</p>
            <button className="btn btn-primary" onClick={() => loadSection(section)}><i className="fas fa-redo" /> Try Again</button>
          </div>
        ) : items.length === 0 ? (
          <div style={{ textAlign:'center', padding:'4rem' }}>
            <div style={{ fontSize:'4rem', color:'var(--text-secondary)', marginBottom:'1rem' }}><i className={`fas ${sectionIcons[section]}`} /></div>
            <h3>No {sectionTitles[section]} found</h3>
            <p style={{ color:'var(--text-secondary)', margin:'1rem 0 2rem' }}>{emptyMessages[section]}</p>
          </div>
        ) : (
          <>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1.5rem' }}>
              <h2>{sectionTitles[section]} ({items.length})</h2>
              <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>
                <i className="fas fa-info-circle" /> Click any item to play
              </div>
            </div>
            <div className="media-grid">
              {items.map(item => {
                const imageUrl = item.ImageTags?.Primary
                  ? `${CONFIG.SERVER_URL}/Items/${item.Id}/Images/Primary?maxHeight=300&quality=90&tag=${item.ImageTags.Primary}`
                  : 'https://via.placeholder.com/200x300/1a1a1a/ffffff?text=No+Image';
                const isWatched = item.UserData?.Played || false;
                const playCount = item.UserData?.PlayCount || 0;
                const lastPlayed = item.UserData?.LastPlayedDate ? `Last watched: ${new Date(item.UserData.LastPlayedDate).toLocaleDateString()}` : '';
                return (
                  <div key={item.Id} className="media-item" onClick={redirectToJellyfin}>
                    <div style={{ position:'relative' }}>
                      <img src={imageUrl} className="media-poster" alt={item.Name}
                        onError={e => { (e.target as HTMLImageElement).src='https://via.placeholder.com/200x300/1a1a1a/ffffff?text=No+Image'; }} />
                      <div className="play-overlay" style={{ position:'absolute', top:0, left:0, right:0, bottom:0, background:'rgba(0,0,0,0.5)', display:'flex', alignItems:'center', justifyContent:'center', opacity:0, transition:'opacity 0.3s' }}>
                        <div className="play-overlay-btn" style={{ background:'var(--primary)', width:50, height:50, borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', transform:'scale(0.8)', transition:'transform 0.3s' }}>
                          <i className="fas fa-play" style={{ color:'white', fontSize:'1.5rem', marginLeft:5 }} />
                        </div>
                      </div>
                      {section === 'new' && (
                        <div style={{ position:'absolute', top:10, right:10, background:'var(--primary)', color:'white', padding:'0.3rem 0.6rem', borderRadius:4, fontSize:'0.8rem', fontWeight:'bold' }}>
                          <i className="fas fa-star" /> NEW
                        </div>
                      )}
                      {isWatched && (
                        <div style={{ position:'absolute', top:10, left:10, background:'var(--success)', color:'white', padding:'0.3rem 0.6rem', borderRadius:4, fontSize:'0.8rem', fontWeight:'bold' }}>
                          <i className="fas fa-check" /> Watched
                        </div>
                      )}
                      {playCount > 1 && (
                        <div style={{ position:'absolute', bottom:10, left:10, background:'rgba(0,0,0,0.7)', color:'white', padding:'0.3rem 0.6rem', borderRadius:4, fontSize:'0.8rem' }}>
                          <i className="fas fa-redo" /> {playCount}x
                        </div>
                      )}
                    </div>
                    <div style={{ padding:'1rem' }}>
                      <h4 style={{ margin:'0 0 0.5rem', fontSize:'1rem', lineHeight:1.3 }}>{item.Name}</h4>
                      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginTop:'0.5rem' }}>
                        <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)' }}>
                          {item.Type==='Movie' ? <><i className="fas fa-film" /> Movie</> : <><i className="fas fa-tv" /> Series</>}
                          {item.ProductionYear ? ` • ${item.ProductionYear}` : ''}
                        </div>
                        {item.CommunityRating && (
                          <div style={{ background:'rgba(255,193,7,0.2)', color:'#ffc107', padding:'0.2rem 0.5rem', borderRadius:4, fontSize:'0.8rem', fontWeight:'bold' }}>
                            <i className="fas fa-star" /> {item.CommunityRating.toFixed(1)}
                          </div>
                        )}
                      </div>
                      {lastPlayed && <div style={{ fontSize:'0.7rem', color:'var(--text-secondary)', marginTop:'0.5rem', fontStyle:'italic' }}>{lastPlayed}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      <div style={{ marginTop:'3rem', textAlign:'center' }}>
        <div style={{ background:'rgba(26,26,26,0.5)', padding:'2rem', borderRadius:15 }}>
          <h3><i className="fas fa-external-link-alt" /> Full Jellyfin Interface</h3>
          <p style={{ margin:'1rem 0', color:'var(--text-secondary)' }}>Access the complete Jellyfin experience with all features</p>
          <a href={CONFIG.SERVER_URL} target="_blank" rel="noreferrer" className="btn btn-primary" style={{ marginTop:'1rem' }}>
            <i className="fas fa-external-link-alt" /> Open Full Jellyfin
          </a>
        </div>
      </div>
    </div>
  );
}

function ProfilePage({ currentUser, subscriptions, navigate, showNotification, jellyfinRequest }: {
  currentUser: User; subscriptions: Record<string,Subscription>; navigate: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>;
}) {
  const subscription = getCurrentSubscription(currentUser.Id, subscriptions);
  const avatarText = currentUser.Name?.charAt(0).toUpperCase() || 'U';

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const current = (form.querySelector('#currentPassword') as HTMLInputElement).value;
    const newPw = (form.querySelector('#newPassword') as HTMLInputElement).value;
    try {
      await jellyfinRequest(`/Users/${currentUser.Id}/Password`, {
        method: 'POST',
        body: JSON.stringify({ CurrentPw: current, NewPw: newPw })
      });
      showNotification('Password changed successfully!', 'success');
      form.reset();
    } catch {
      showNotification('Failed to change password', 'error');
    }
  }

  return (
    <div style={{ maxWidth:700, margin:'0 auto' }}>
      <h1>My Profile</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>Your account information</p>
      <div className="card" style={{ marginBottom:'2rem' }}>
        <div style={{ display:'flex', alignItems:'center', gap:'2rem', marginBottom:'2rem' }}>
          <div style={{ width:80, height:80, borderRadius:'50%', background:'var(--gradient)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:'2rem', fontWeight:'bold', color:'white' }}>
            {avatarText}
          </div>
          <div>
            <h2>{currentUser.Name}</h2>
            <p style={{ color:'var(--text-secondary)' }}>{currentUser.Email || 'No email set'}</p>
            <span className={`badge ${currentUser.Policy?.IsAdministrator ? 'badge-info' : 'badge-success'}`}>
              {currentUser.Policy?.IsAdministrator ? 'Administrator' : 'User'}
            </span>
          </div>
        </div>
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:'1rem' }}>
          <div style={{ background:'rgba(255,255,255,0.05)', padding:'1rem', borderRadius:8 }}>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>User ID</div>
            <div style={{ fontFamily:'monospace', fontSize:'0.9rem', marginTop:'0.3rem' }}>{currentUser.Id?.substring(0,16)}...</div>
          </div>
          <div style={{ background:'rgba(255,255,255,0.05)', padding:'1rem', borderRadius:8 }}>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Subscription</div>
            <div style={{ fontWeight:600, marginTop:'0.3rem' }}>{subscription ? `${subscription.planName} Plan` : 'None'}</div>
          </div>
          {subscription && (
            <div style={{ background:'rgba(255,255,255,0.05)', padding:'1rem', borderRadius:8 }}>
              <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Status</div>
              <div style={{ marginTop:'0.3rem' }}>
                <span className={`badge ${subscription.isActive?'badge-success':'badge-danger'}`}>
                  {subscription.isActive?`Active • ${subscription.daysRemaining} days`:'Expired'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="card" style={{ marginBottom:'2rem' }}>
        <h3 style={{ marginBottom:'1rem' }}><i className="fas fa-key" /> Change Password</h3>
        <form onSubmit={changePassword}>
          <div className="form-group">
            <label htmlFor="currentPassword">Current Password</label>
            <input type="password" id="currentPassword" className="form-control" placeholder="Enter current password" required />
          </div>
          <div className="form-group">
            <label htmlFor="newPassword">New Password</label>
            <input type="password" id="newPassword" className="form-control" placeholder="Enter new password" required />
          </div>
          <button type="submit" className="btn btn-primary"><i className="fas fa-save" /> Change Password</button>
        </form>
      </div>
      <div style={{ display:'flex', gap:'1rem', flexWrap:'wrap' }}>
        <button className="btn btn-primary" onClick={() => navigate('subscription')}><i className="fas fa-crown" /> My Subscription</button>
        <button className="btn btn-secondary" onClick={() => navigate('pricing')}><i className="fas fa-tag" /> View Plans</button>
        <a href={CONFIG.SERVER_URL} target="_blank" rel="noreferrer" className="btn btn-secondary">
          <i className="fas fa-external-link-alt" /> Open Jellyfin
        </a>
      </div>
    </div>
  );
}

function DashboardPage({ jellyfinRequest, subscriptions, paymentHistory }: {
  jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>;
  subscriptions: Record<string,Subscription>; paymentHistory: Payment[];
}) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [usersCount, setUsersCount] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      jellyfinRequest('/Sessions').catch(() => []),
      jellyfinRequest('/Users').catch(() => [])
    ]).then(([s, u]) => {
      setSessions(s || []);
      setUsersCount((u || []).length);
      setLoading(false);
    });
  }, []);

  const activeStreams = sessions.filter(s => s.NowPlayingItem).length;
  const onlineUsers = sessions.filter(s => s.IsActive).length;
  const totalSubscribers = Object.keys(subscriptions).length;
  const activeSubscribers = Object.values(subscriptions).filter(s => new Date(s.expiryDate) > new Date()).length;
  const monthlyRevenue = paymentHistory.filter(p => {
    const d = new Date(p.date);
    const ago = new Date(); ago.setMonth(ago.getMonth()-1);
    return d > ago;
  }).reduce((s,p) => s+p.amount, 0);

  if (loading) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  return (
    <div>
      <h1>Admin Dashboard</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>Real-time monitoring and analytics</p>
      <div className="dashboard-cards">
        <div className="card"><h3>Active Streams</h3><div className="value">{activeStreams}</div><p>Currently playing</p></div>
        <div className="card"><h3>Online Users</h3><div className="value">{onlineUsers}</div><p>Connected now</p></div>
        <div className="card"><h3>Subscribers</h3><div className="value">{totalSubscribers}</div><p>{activeSubscribers} active</p></div>
        <div className="card"><h3>Monthly Revenue</h3><div className="value">KSh {monthlyRevenue.toLocaleString()}</div><p>Last 30 days</p></div>
      </div>
      <h2 style={{ marginTop:'3rem' }}>Recent Activity</h2>
      <div className="table-container">
        <table className="data-table">
          <thead><tr><th>User</th><th>Action</th><th>Time</th><th>Device</th></tr></thead>
          <tbody>
            {sessions.slice(0,10).map(s => (
              <tr key={s.Id}>
                <td>{s.UserName || 'Unknown'}</td>
                <td>{s.NowPlayingItem ? `Watching ${s.NowPlayingItem.Name}` : 'Browsing'}</td>
                <td>{s.LastActivityDate ? new Date(s.LastActivityDate).toLocaleTimeString() : '-'}</td>
                <td>{s.DeviceName || 'Unknown'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ClientsPage({ jellyfinRequest, subscriptions, navigate, setPage, showNotification, setAppState }: {
  jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>; subscriptions: Record<string,Subscription>;
  navigate: (p:string)=>void; setPage: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; setAppState: React.Dispatch<React.SetStateAction<AppState>>;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => { jellyfinRequest('/Users').then(u => { setUsers(u||[]); setLoading(false); }).catch(() => setLoading(false)); }, []);

  async function deleteUser(userId: string, isAdmin: boolean) {
    if (isAdmin) return;
    if (!confirm('⚠️ WARNING: This will permanently delete the user account. This action cannot be undone!\n\nAre you sure?')) return;
    try {
      await jellyfinRequest(`/Users/${userId}`, { method:'DELETE' });
      const subs = getStoredSubscriptions();
      delete subs[userId];
      localStorage.setItem('subscriptions', JSON.stringify(subs));
      setAppState(s => ({ ...s, subscriptions: subs }));
      showNotification('✅ User account deleted successfully!', 'success');
      setUsers(u => u.filter(x => x.Id !== userId));
    } catch {
      showNotification('❌ Failed to delete user account', 'error');
    }
  }

  function exportCSV() {
    const rows = users.map(u => {
      const sub = getCurrentSubscription(u.Id, subscriptions);
      return `${u.Id},${u.Name},${u.Email||''},${sub?.planName||''},${sub?.isActive?'Active':'Inactive'}`;
    });
    const csv = 'ID,Name,Email,Plan,Status\n' + rows.join('\n');
    const blob = new Blob([csv], { type:'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'clients_export.csv'; a.click();
    showNotification('Clients exported to CSV', 'success');
  }

  const filtered = searchQuery.trim().length >= 2
    ? users.filter(u => {
        const q = searchQuery.toLowerCase();
        const sub = getCurrentSubscription(u.Id, subscriptions);
        return u.Name?.toLowerCase().includes(q) || u.Email?.toLowerCase().includes(q) || u.Id?.toLowerCase().includes(q) || sub?.planName?.toLowerCase().includes(q);
      })
    : users;

  const activeSubs = users.filter(u => getCurrentSubscription(u.Id, subscriptions)?.isActive).length;
  const admins = users.filter(u => u.Policy?.IsAdministrator).length;
  const expiringSoon = users.filter(u => { const s = getCurrentSubscription(u.Id, subscriptions); return s?.isActive && (s.daysRemaining||0) <= 7; }).length;

  if (loading) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <div>
          <h1><i className="fas fa-users" /> Client Management</h1>
          <p style={{ color:'var(--text-secondary)', marginTop:'0.5rem' }}>Manage all registered users and subscriptions</p>
        </div>
        <div style={{ display:'flex', gap:'1rem' }}>
          <button className="btn btn-primary" onClick={exportCSV}><i className="fas fa-download" /> Export CSV</button>
          <button className="btn btn-success" onClick={() => navigate('clients')}><i className="fas fa-sync-alt" /> Refresh</button>
        </div>
      </div>
      <div className="dashboard-cards" style={{ marginBottom:'2rem' }}>
        <div className="card"><h3>Total Users</h3><div className="value">{users.length}</div><p>Registered accounts</p></div>
        <div className="card"><h3>Active Subs</h3><div className="value">{activeSubs}</div><p>Active subscriptions</p></div>
        <div className="card"><h3>Admins</h3><div className="value">{admins}</div><p>Administrator accounts</p></div>
        <div className="card"><h3>Expiring Soon</h3><div className="value">{expiringSoon}</div><p>Within 7 days</p></div>
      </div>
      <div style={{ marginBottom:'1.5rem', display:'flex', gap:'1rem' }}>
        <input type="text" className="form-control" placeholder="Search clients by name, email, ID, or subscription..." style={{ flex:1 }}
          value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
      </div>
      {searchQuery.trim().length >= 2 && (
        <p style={{ color:'var(--text-secondary)', marginBottom:'1rem' }}>Found {filtered.length} results for "{searchQuery}"</p>
      )}
      <UsersTable users={filtered} subscriptions={subscriptions} onEdit={uid => setPage(`editUser:${uid}`)} onDelete={deleteUser} />
    </div>
  );
}

function UsersTable({ users, subscriptions, onEdit, onDelete }: {
  users: User[]; subscriptions: Record<string,Subscription>; onEdit: (id:string)=>void; onDelete: (id:string,isAdmin:boolean)=>void;
}) {
  if (users.length === 0) return (
    <div style={{ textAlign:'center', padding:'4rem' }}>
      <div style={{ fontSize:'4rem', color:'var(--text-secondary)', marginBottom:'1rem' }}><i className="fas fa-users-slash" /></div>
      <h3>No Users Found</h3>
    </div>
  );
  return (
    <div className="table-container">
      <table className="data-table">
        <thead><tr><th>User</th><th>Email</th><th>Subscription</th><th>Status</th><th>Expiry</th><th>Last Active</th><th>Actions</th></tr></thead>
        <tbody>
          {users.map(user => {
            const sub = getCurrentSubscription(user.Id, subscriptions);
            const isAdm = user.Policy?.IsAdministrator;
            const lastActive = user.LastActivityDate ? new Date(user.LastActivityDate).toLocaleDateString() : 'Never';
            return (
              <tr key={user.Id}>
                <td>
                  <div style={{ display:'flex', alignItems:'center', gap:'1rem' }}>
                    <div style={{ width:40, height:40, borderRadius:'50%', background: isAdm?'var(--gradient)':'rgba(0,164,220,0.5)', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', color:'white' }}>
                      {user.Name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontWeight:600, display:'flex', alignItems:'center', gap:'0.5rem' }}>
                        {user.Name}
                        {isAdm && <span className="badge badge-info" style={{ fontSize:'0.7rem', padding:'0.2rem 0.5rem' }}>Admin</span>}
                      </div>
                      <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>ID: {user.Id.substring(0,8)}...</div>
                    </div>
                  </div>
                </td>
                <td>{user.Email || <span style={{ color:'var(--text-secondary)', fontStyle:'italic' }}>No email</span>}</td>
                <td>
                  {sub ? (
                    <div>
                      <strong>{sub.planName}</strong>
                      <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>KSh {sub.price} • {sub.daysRemaining} days left</div>
                    </div>
                  ) : <span className="badge badge-warning">No Subscription</span>}
                </td>
                <td>
                  {sub ? (
                    <span className={`badge ${sub.isActive?'badge-success':'badge-danger'}`}>
                      <i className="fas fa-circle" style={{ fontSize:'0.6rem' }} /> {sub.isActive?'Active':'Expired'}
                    </span>
                  ) : <span className="badge badge-secondary">Inactive</span>}
                </td>
                <td>
                  {sub ? (
                    <>
                      <div style={{ fontWeight:500 }}>{new Date(sub.expiryDate).toLocaleDateString()}</div>
                      <div style={{ fontSize:'0.8rem', color: sub.daysRemaining <= 7 ? 'var(--warning)' : 'var(--text-secondary)', marginTop:'0.2rem' }}>
                        {sub.daysRemaining <= 7 && <i className="fas fa-exclamation-triangle" />} {sub.daysRemaining} days
                      </div>
                    </>
                  ) : '-'}
                </td>
                <td>
                  <div>{lastActive}</div>
                  {user.LastLoginDate && <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}><i className="fas fa-sign-in-alt" /> {new Date(user.LastLoginDate).toLocaleDateString()}</div>}
                </td>
                <td>
                  <div style={{ display:'flex', gap:'0.5rem', flexWrap:'wrap' }}>
                    <button className="btn btn-secondary" onClick={() => onEdit(user.Id)} style={{ padding:'0.5rem 0.8rem', flex:1 }}>
                      <i className="fas fa-edit" /> Edit
                    </button>
                    {!isAdm ? (
                      <button className="btn btn-danger" onClick={() => onDelete(user.Id, false)} style={{ padding:'0.5rem' }}>
                        <i className="fas fa-trash" />
                      </button>
                    ) : (
                      <button className="btn" style={{ padding:'0.5rem', background:'rgba(255,255,255,0.1)', color:'var(--text-secondary)' }} disabled>
                        <i className="fas fa-shield-alt" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ActivityPage({ jellyfinRequest }: { jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any> }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => { jellyfinRequest('/Sessions').then(s => { setSessions(s||[]); setLoading(false); }).catch(() => setLoading(false)); }, []);

  const activeSessions = sessions.filter(s => s.IsActive);

  if (loading) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  return (
    <div>
      <h1>Live Activity</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>Real-time user streaming activity</p>
      <div className="dashboard-cards">
        <div className="card"><h3>Active Streams</h3><div className="value">{sessions.filter(s=>s.NowPlayingItem).length}</div><p>Currently playing</p></div>
        <div className="card"><h3>Online Users</h3><div className="value">{activeSessions.length}</div><p>Connected now</p></div>
        <div className="card"><h3>Unique Devices</h3><div className="value">{[...new Set(sessions.map(s=>s.DeviceId))].length}</div><p>Active devices</p></div>
      </div>
      <h2 style={{ marginTop:'3rem' }}>Currently Watching</h2>
      {activeSessions.filter(s=>s.NowPlayingItem).length > 0 ? (
        activeSessions.filter(s=>s.NowPlayingItem).map(session => {
          const item = session.NowPlayingItem!;
          const progress = Math.round((session.PlayState?.PositionTicks||0) / (item.RunTimeTicks||1) * 100);
          return (
            <div key={session.Id} className="card" style={{ marginBottom:'1rem' }}>
              <div style={{ display:'flex', alignItems:'center', gap:'1rem', marginBottom:'0.5rem' }}>
                <div style={{ width:40, height:40, borderRadius:'50%', background:'var(--gradient)', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', color:'white' }}>
                  {(session.UserName||'?').charAt(0).toUpperCase()}
                </div>
                <div>
                  <strong>{session.UserName}</strong>
                  <div style={{ fontSize:'0.9rem', color:'var(--text-secondary)' }}>{session.DeviceName} • {session.Client}</div>
                </div>
              </div>
              <div>
                <div style={{ display:'flex', alignItems:'center', gap:'1rem' }}>
                  <div style={{ width:60, height:60, borderRadius:6, background:'rgba(0,0,0,0.3)', display:'flex', alignItems:'center', justifyContent:'center', color:'var(--primary)' }}>
                    <i className="fas fa-play" />
                  </div>
                  <div style={{ flex:1 }}>
                    <strong>{item.Name}</strong>
                    <div style={{ fontSize:'0.9rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>
                      {item.Type} • {formatDuration(session.PlayState?.PositionTicks||0)} / {formatDuration(item.RunTimeTicks||0)}
                    </div>
                  </div>
                  <div style={{ textAlign:'right' }}>
                    <div style={{ fontSize:'1.2rem', fontWeight:'bold' }}>{progress}%</div>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)' }}>Progress</div>
                  </div>
                </div>
                <div style={{ background:'rgba(255,255,255,0.1)', height:4, borderRadius:2, marginTop:'0.8rem' }}>
                  <div style={{ width:`${progress}%`, height:'100%', background:'var(--gradient)', borderRadius:2 }} />
                </div>
              </div>
            </div>
          );
        })
      ) : (
        <div className="card" style={{ textAlign:'center', padding:'3rem' }}>
          <i className="fas fa-tv fa-2x" style={{ color:'var(--text-secondary)', marginBottom:'1rem', display:'block' }} />
          <h3>No active streams</h3>
          <p>No users are currently watching content</p>
        </div>
      )}
    </div>
  );
}

function AnalyticsPage({ jellyfinRequest, subscriptions, showNotification, navigate }: {
  jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>;
  subscriptions: Record<string,Subscription>;
  showNotification: (m:string,t?:string)=>void;
  navigate: (p:string)=>void;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[] | null>(null);

  const stats = getVisitorStats();
  const recentVisits = getRecentVisits(50);
  const allSubs = Object.values(subscriptions);
  const activeSubsCount = allSubs.filter(s => new Date(s.expiryDate) > new Date()).length;

  useEffect(() => {
    jellyfinRequest('/Users').then(u => { setUsers(u||[]); setLoading(false); }).catch(() => setLoading(false));
  }, []);

  function handleSearch() {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) { showNotification('Please enter at least 2 characters to search', 'warning'); return; }
    const results = users.filter(u => {
      const sub = getCurrentSubscription(u.Id, subscriptions);
      return u.Name?.toLowerCase().includes(q) || u.Email?.toLowerCase().includes(q) || u.Id?.toLowerCase().includes(q) ||
        sub?.planName?.toLowerCase().includes(q) || sub?.status?.toLowerCase().includes(q);
    });
    setSearchResults(results);
  }

  if (loading) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <div>
          <h1><i className="fas fa-chart-line" /> Portal Analytics</h1>
          <p style={{ color:'var(--text-secondary)', marginTop:'0.5rem' }}>Visitor statistics and portal usage analytics</p>
        </div>
        <div style={{ display:'flex', gap:'1rem' }}>
          <button className="btn btn-success" onClick={() => navigate('analytics')}><i className="fas fa-sync-alt" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => exportVisitorData(showNotification)}><i className="fas fa-download" /> Export Data</button>
        </div>
      </div>

      <div className="dashboard-cards" style={{ marginBottom:'2rem' }}>
        <div className="card"><h3>Total Portal Visits</h3><div className="value">{stats.totalVisits}</div><p>All time</p></div>
        <div className="card"><h3>Unique Visitors</h3><div className="value">{stats.uniqueVisitors}</div><p>Different users</p></div>
        <div className="card"><h3>Today's Visits</h3><div className="value">{stats.todayVisits}</div><p>Last 24 hours</p></div>
        <div className="card"><h3>Active Subscribers</h3><div className="value">{activeSubsCount}</div><p>Currently active</p></div>
      </div>

      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'2rem', marginBottom:'2rem' }}>
        <div className="card">
          <h3><i className="fas fa-users" /> Visitor Growth</h3>
          <div style={{ padding:'1rem' }}>
            <div style={{ display:'flex', justifyContent:'space-between', marginBottom:'1rem' }}>
              <div>
                <div style={{ fontSize:'0.9rem', color:'var(--text-secondary)' }}>Last 7 Days</div>
                <div style={{ fontSize:'1.5rem', fontWeight:'bold' }}>{stats.thisWeekVisits}</div>
              </div>
              <div>
                <div style={{ fontSize:'0.9rem', color:'var(--text-secondary)' }}>Last 30 Days</div>
                <div style={{ fontSize:'1.5rem', fontWeight:'bold' }}>{stats.thisMonthVisits}</div>
              </div>
            </div>
            <div style={{ background:'rgba(255,255,255,0.05)', padding:'1rem', borderRadius:8 }}>
              <div style={{ fontSize:'0.9rem', color:'var(--text-secondary)', marginBottom:'0.5rem' }}>
                <i className="fas fa-info-circle" /> Visitor Trends
              </div>
              <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)' }}>
                Average daily visits: {Math.round(stats.totalVisits / 30)} (estimated)
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <h3><i className="fas fa-search" /> Quick Search</h3>
          <div style={{ padding:'1rem' }}>
            <div className="form-group">
              <input type="text" className="form-control" placeholder="Search clients by name, email, or ID..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyUp={e => { if (e.key === 'Enter') handleSearch(); }} />
            </div>
            <button className="btn btn-primary" onClick={handleSearch} style={{ width:'100%', marginTop:'0.5rem' }}>
              <i className="fas fa-search" /> Search Clients
            </button>
            <div style={{ marginTop:'1rem', fontSize:'0.9rem', color:'var(--text-secondary)' }}>
              <i className="fas fa-lightbulb" /> Tip: Search for names, emails, or subscription status
            </div>
          </div>
        </div>
      </div>

      {searchResults !== null && (
        <div style={{ marginBottom:'2rem' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1rem' }}>
            <h2>Search Results ({searchResults.length})</h2>
            <button className="btn btn-secondary" onClick={() => setSearchResults(null)}><i className="fas fa-times" /> Clear</button>
          </div>
          {searchResults.length === 0 ? (
            <div style={{ textAlign:'center', padding:'2rem', background:'rgba(26,26,26,0.5)', borderRadius:10 }}>
              <i className="fas fa-search fa-2x" style={{ color:'var(--text-secondary)', marginBottom:'1rem', display:'block' }} />
              <p>No clients found matching "{searchQuery}"</p>
            </div>
          ) : (
            <UsersTable users={searchResults} subscriptions={subscriptions} onEdit={() => {}} onDelete={() => {}} />
          )}
        </div>
      )}

      <h2 style={{ marginBottom:'1rem' }}>Recent Portal Activity</h2>
      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Time</th><th>User</th><th>Action</th><th>Page</th><th>Device Info</th>
            </tr>
          </thead>
          <tbody>
            {recentVisits.map((visit, i) => {
              const time = new Date(visit.timestamp);
              return (
                <tr key={i}>
                  <td>
                    <div>{time.toLocaleDateString()}</div>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)' }}>{time.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</div>
                  </td>
                  <td>
                    <div style={{ fontWeight:600 }}>{visit.name}</div>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>ID: {visit.id}</div>
                  </td>
                  <td>
                    <span className={`badge ${visit.action.includes('login')?'badge-success':visit.action.includes('visit')?'badge-info':'badge-secondary'}`}>
                      {visit.action.replace('_',' ')}
                    </span>
                  </td>
                  <td>{visit.page}</td>
                  <td>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', maxWidth:200, overflow:'hidden', textOverflow:'ellipsis' }}>
                      {visit.userAgent}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ textAlign:'center', marginTop:'2rem', padding:'1.5rem', background:'rgba(26,26,26,0.5)', borderRadius:10 }}>
        <h3><i className="fas fa-chart-pie" /> Analytics Summary</h3>
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(150px, 1fr))', gap:'1rem', marginTop:'1rem' }}>
          <div>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Total Users</div>
            <div style={{ fontSize:'1.2rem', fontWeight:600 }}>{users.length}</div>
          </div>
          <div>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Admin Users</div>
            <div style={{ fontSize:'1.2rem', fontWeight:600 }}>{users.filter(u => u.Policy?.IsAdministrator).length}</div>
          </div>
          <div>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Subscriptions</div>
            <div style={{ fontSize:'1.2rem', fontWeight:600 }}>{allSubs.length}</div>
          </div>
          <div>
            <div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Active Today</div>
            <div style={{ fontSize:'1.2rem', fontWeight:600 }}>{stats.todayVisits}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AdminSubscriptionsPage({ jellyfinRequest, subscriptions, navigate, setPage, showNotification, setAppState }: {
  jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>; subscriptions: Record<string,Subscription>;
  navigate: (p:string)=>void; setPage: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; setAppState: React.Dispatch<React.SetStateAction<AppState>>;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  useEffect(() => { jellyfinRequest('/Users').then(u => { setUsers(u||[]); setLoading(false); }).catch(() => setLoading(false)); }, []);

  const allSubs = Object.entries(subscriptions).map(([userId, sub]) => {
    const user = users.find(u => u.Id === userId) || { Id: userId, Name:'Unknown User', Email:'' };
    const exp = new Date(sub.expiryDate);
    const now = new Date();
    const daysRemaining = Math.max(0, Math.ceil((exp.getTime()-now.getTime())/(1000*60*60*24)));
    const isActive = exp > now;
    return { userId, user, ...sub, daysRemaining, isActive, isExpired: !isActive };
  }).sort((a,b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

  const activeSubs = allSubs.filter(s => s.isActive).length;
  const expiringSoon = allSubs.filter(s => s.isActive && s.daysRemaining <= 7).length;
  const expiredSubs = allSubs.filter(s => !s.isActive).length;
  const monthlyRevenue = allSubs.filter(s => s.isActive).reduce((sum,s) => sum + (s.price||0), 0);

  const filtered = allSubs.filter(s => {
    if (filter === 'active') return s.isActive;
    if (filter === 'expiring') return s.isActive && s.daysRemaining <= 7;
    if (filter === 'expired') return !s.isActive;
    return true;
  });

  function quickRenew(userId: string, days: number) {
    const subs = getStoredSubscriptions();
    const sub = subs[userId];
    if (!sub) return;
    const currentDate = new Date(sub.expiryDate) > new Date() ? new Date(sub.expiryDate) : new Date();
    const newExpiry = new Date(currentDate);
    newExpiry.setDate(newExpiry.getDate() + days);
    subs[userId].expiryDate = newExpiry.toISOString();
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    setAppState(s => ({ ...s, subscriptions: subs }));
    showNotification(`Subscription renewed for ${days} days`, 'success');
  }

  function deleteSub(userId: string) {
    if (!confirm('Delete this subscription? The user will lose access immediately.')) return;
    const subs = getStoredSubscriptions();
    delete subs[userId];
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    setAppState(s => ({ ...s, subscriptions: subs }));
    showNotification('Subscription deleted', 'success');
  }

  function exportSubs() {
    const csv = 'User ID,Plan,Price,Purchase Date,Expiry Date,Status,Days Remaining\n' +
      allSubs.map(s => `${s.userId},${s.planName},${s.price},${s.purchaseDate},${s.expiryDate},${s.isActive?'Active':'Expired'},${s.daysRemaining}`).join('\n');
    const blob = new Blob([csv], { type:'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'subscriptions_export.csv'; a.click();
    showNotification('Subscriptions exported to CSV', 'success');
  }

  if (loading) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <div>
          <h1><i className="fas fa-credit-card" /> Subscriptions Management</h1>
          <p style={{ color:'var(--text-secondary)', marginTop:'0.5rem' }}>Manage all client subscriptions</p>
        </div>
        <div style={{ display:'flex', gap:'1rem' }}>
          <button className="btn btn-success" onClick={() => navigate('subscriptions')}><i className="fas fa-sync-alt" /> Refresh</button>
          <button className="btn btn-primary" onClick={exportSubs}><i className="fas fa-download" /> Export</button>
        </div>
      </div>
      <div className="dashboard-cards" style={{ marginBottom:'2rem' }}>
        <div className="card"><h3>Total Subscriptions</h3><div className="value">{allSubs.length}</div><p>All time</p></div>
        <div className="card"><h3>Active</h3><div className="value" style={{ color:'var(--success)' }}>{activeSubs}</div><p>Currently active</p></div>
        <div className="card"><h3>Expiring Soon</h3><div className="value" style={{ color:'var(--warning)' }}>{expiringSoon}</div><p>Within 7 days</p></div>
        <div className="card"><h3>Monthly Revenue</h3><div className="value" style={{ color:'var(--primary)' }}>KSh {monthlyRevenue.toLocaleString()}</div><p>From active subs</p></div>
      </div>
      <div style={{ margin:'2rem 0', display:'flex', gap:'1rem', flexWrap:'wrap' }}>
        <button className={`btn ${filter==='all'?'btn-primary':'btn-secondary'}`} onClick={() => setFilter('all')}>All ({allSubs.length})</button>
        <button className={`btn ${filter==='active'?'btn-success':'btn-secondary'}`} onClick={() => setFilter('active')}>Active ({activeSubs})</button>
        <button className={`btn ${filter==='expiring'?'btn-warning':'btn-secondary'}`} onClick={() => setFilter('expiring')}>Expiring Soon ({expiringSoon})</button>
        <button className={`btn ${filter==='expired'?'btn-danger':'btn-secondary'}`} onClick={() => setFilter('expired')}>Expired ({expiredSubs})</button>
      </div>
      {filtered.length === 0 ? (
        <div style={{ textAlign:'center', padding:'4rem' }}>
          <div style={{ fontSize:'4rem', color:'var(--text-secondary)', marginBottom:'1rem' }}><i className="fas fa-credit-card" /></div>
          <h3>No Subscriptions Found</h3>
        </div>
      ) : (
        <div className="table-container">
          <table className="data-table">
            <thead><tr><th>User</th><th>Plan</th><th>Amount</th><th>Purchase Date</th><th>Expiry Date</th><th>Days Left</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {filtered.map(sub => (
                <tr key={sub.userId}>
                  <td>
                    <div style={{ display:'flex', alignItems:'center', gap:'1rem' }}>
                      <div style={{ width:40, height:40, borderRadius:'50%', background:'var(--gradient)', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:'bold', color:'white' }}>
                        {sub.user.Name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div style={{ fontWeight:600 }}>{sub.user.Name}</div>
                        <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>{sub.user.Email||'No email'}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <strong>{sub.planName}</strong>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>{SUBSCRIPTION_PLANS[sub.planId]?.features[0]||''}</div>
                  </td>
                  <td><div style={{ fontWeight:600, color:'var(--primary)' }}>KSh {sub.price.toLocaleString()}</div></td>
                  <td>
                    <div>{new Date(sub.purchaseDate).toLocaleDateString()}</div>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>{new Date(sub.purchaseDate).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</div>
                  </td>
                  <td>
                    <div>{new Date(sub.expiryDate).toLocaleDateString()}</div>
                    <div style={{ fontSize:'0.8rem', color:'var(--text-secondary)', marginTop:'0.2rem' }}>{new Date(sub.expiryDate).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</div>
                  </td>
                  <td><div style={{ fontWeight:600, color: sub.daysRemaining <= 7 ? 'var(--warning)' : 'var(--success)' }}>{sub.daysRemaining}</div></td>
                  <td>
                    <span className={`badge ${sub.isActive?'badge-success':'badge-danger'}`}>
                      <i className="fas fa-circle" style={{ fontSize:'0.6rem' }} /> {sub.isActive?'Active':'Expired'}
                    </span>
                  </td>
                  <td>
                    <div style={{ display:'flex', gap:'0.5rem', flexWrap:'wrap' }}>
                      <button className="btn btn-secondary" onClick={() => setPage(`editUser:${sub.userId}`)} style={{ padding:'0.5rem 0.8rem' }}><i className="fas fa-edit" /> Edit</button>
                      <button className="btn btn-success" onClick={() => quickRenew(sub.userId, 30)} style={{ padding:'0.5rem' }} title="Renew 30 days"><i className="fas fa-sync-alt" /></button>
                      <button className="btn btn-danger" onClick={() => deleteSub(sub.userId)} style={{ padding:'0.5rem' }} title="Delete Subscription"><i className="fas fa-trash" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AdminPaymentsPage({ paymentHistory, showNotification }: { paymentHistory: Payment[]; showNotification: (m:string,t?:string)=>void }) {
  function exportPayments() {
    const csv = 'Transaction ID,User ID,Plan,Amount,Date,Type,Status\n' +
      paymentHistory.map(p => `${p.id},${p.userId},${SUBSCRIPTION_PLANS[p.planId]?.name||p.planId},${p.amount},${p.date},${p.type||'purchase'},${p.status}`).join('\n');
    const blob = new Blob([csv], { type:'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'payments_export.csv'; a.click();
    showNotification('Payments exported to CSV', 'success');
  }
  return (
    <div>
      <h1>Payment History</h1>
      <p style={{ color:'var(--text-secondary)', marginBottom:'2rem' }}>All M-Pesa transactions</p>
      <div className="table-container">
        <table className="data-table">
          <thead><tr><th>Transaction ID</th><th>User ID</th><th>Plan</th><th>Amount</th><th>Date</th><th>Type</th><th>Status</th></tr></thead>
          <tbody>
            {[...paymentHistory].reverse().map(p => (
              <tr key={p.id}>
                <td><code>{p.id}</code></td>
                <td>{p.userId}</td>
                <td>{SUBSCRIPTION_PLANS[p.planId]?.name||p.planId}</td>
                <td><strong>KSh {p.amount.toLocaleString()}</strong></td>
                <td>{new Date(p.date).toLocaleString()}</td>
                <td><span className={`badge ${p.type==='renewal'?'badge-info':p.type==='upgrade'?'badge-warning':'badge-success'}`}>{p.type||'purchase'}</span></td>
                <td><span className="badge badge-success"><i className="fas fa-check-circle" /> Completed</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ textAlign:'center', marginTop:'2rem', padding:'2rem', background:'rgba(26,26,26,0.5)', borderRadius:10 }}>
        <h3>Total Revenue: KSh {paymentHistory.reduce((s,p) => s+p.amount, 0).toLocaleString()}</h3>
        <button className="btn btn-primary" onClick={exportPayments} style={{ marginTop:'1rem' }}>
          <i className="fas fa-file-export" /> Export to CSV
        </button>
      </div>
    </div>
  );
}

function EditUserPage({ userId, jellyfinRequest, subscriptions, navigate, setPage, showNotification, setAppState }: {
  userId: string; jellyfinRequest: (e:string,o?:RequestInit)=>Promise<any>;
  subscriptions: Record<string,Subscription>; navigate: (p:string)=>void; setPage: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; setAppState: React.Dispatch<React.SetStateAction<AppState>>;
}) {
  const [user, setUser] = useState<User|null>(null);
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [expiryDate, setExpiryDate] = useState('');
  const subscription = getCurrentSubscription(userId, subscriptions);

  useEffect(() => {
    Promise.all([
      jellyfinRequest(`/Users/${userId}`),
      jellyfinRequest('/Sessions').catch(() => [])
    ]).then(([u, sessions]) => {
      setUser(u);
      const devs = (sessions||[]).filter((s:any) => s.UserId === userId).map((s:any) => ({
        name: s.DeviceName||'Unknown', client: s.Client||'Unknown',
        lastActive: s.LastActivityDate ? new Date(s.LastActivityDate).toLocaleString() : 'Never'
      }));
      setDevices(devs);
      if (subscription?.expiryDate) {
        setExpiryDate(new Date(subscription.expiryDate).toISOString().split('T')[0]);
      }
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [userId]);

  async function saveUserInfo(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    try {
      const updated = {
        ...user,
        Name: (document.getElementById('editUserName') as HTMLInputElement).value,
        Email: (document.getElementById('editUserEmail') as HTMLInputElement).value || '',
        Policy: {
          ...user.Policy,
          MaxStreamCount: parseInt((document.getElementById('editUserMaxStreams') as HTMLInputElement).value)||1,
          MaxActiveSessions: parseInt((document.getElementById('editUserMaxSessions') as HTMLInputElement).value)||3,
          IsAdministrator: (document.getElementById('editUserIsAdmin') as HTMLInputElement).checked,
          IsDisabled: (document.getElementById('editUserIsDisabled') as HTMLInputElement).checked,
          IsHidden: (document.getElementById('editUserIsHidden') as HTMLInputElement).checked,
        }
      };
      await jellyfinRequest(`/Users/${userId}`, { method:'POST', body: JSON.stringify(updated) });
      showNotification('✅ User information saved successfully!', 'success');
    } catch {
      showNotification('❌ Failed to save user', 'error');
    }
  }

  function updateExpiryDate() {
    if (!expiryDate) { showNotification('❌ Please select a date', 'error'); return; }
    const newExpiry = new Date(expiryDate + 'T23:59:59');
    const subs = getStoredSubscriptions();
    if (subs[userId]) {
      subs[userId].expiryDate = newExpiry.toISOString();
      localStorage.setItem('subscriptions', JSON.stringify(subs));
      setAppState(s => ({ ...s, subscriptions: subs }));
      showNotification('✅ Expiry date updated to ' + newExpiry.toLocaleDateString(), 'success');
    } else {
      showNotification('❌ No subscription found', 'error');
    }
  }

  function quickRenew(days: number) {
    const subs = getStoredSubscriptions();
    const sub = subs[userId];
    if (!sub) return;
    const currentDate = new Date(sub.expiryDate) > new Date() ? new Date(sub.expiryDate) : new Date();
    const newExpiry = new Date(currentDate);
    newExpiry.setDate(newExpiry.getDate() + days);
    setExpiryDate(newExpiry.toISOString().split('T')[0]);
    showNotification(`✅ Date set to ${days} days from now. Click "Update" to save.`, 'info');
  }

  async function resetPassword() {
    const newPw = prompt('Enter new password for this user (minimum 6 characters):', '');
    if (!newPw || newPw.length < 6) { if(newPw) showNotification('❌ Password must be at least 6 characters', 'error'); return; }
    try {
      await jellyfinRequest(`/Users/${userId}/Password`, { method:'POST', body: JSON.stringify({ NewPw: newPw, CurrentPw:'', ResetPassword: true }) });
      showNotification('✅ Password reset successfully!', 'success');
    } catch {
      showNotification('❌ Failed to reset password', 'error');
    }
  }

  async function deleteAccount() {
    if (!confirm('⚠️ WARNING: This will permanently delete the user account. This action cannot be undone!\n\nAre you sure?')) return;
    try {
      await jellyfinRequest(`/Users/${userId}`, { method:'DELETE' });
      const subs = getStoredSubscriptions();
      delete subs[userId];
      localStorage.setItem('subscriptions', JSON.stringify(subs));
      setAppState(s => ({ ...s, subscriptions: subs }));
      showNotification('✅ User account deleted successfully!', 'success');
      navigate('clients');
    } catch {
      showNotification('❌ Failed to delete user account', 'error');
    }
  }

  function cancelSubscription() {
    if (!confirm('Cancel this subscription? The user will lose access immediately.')) return;
    const subs = getStoredSubscriptions();
    delete subs[userId];
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    setAppState(s => ({ ...s, subscriptions: subs }));
    showNotification('✅ Subscription cancelled', 'success');
  }

  if (loading || !user) return <div style={{ textAlign:'center', padding:'4rem' }}><i className="fas fa-spinner fa-spin fa-3x" style={{ color:'var(--primary)' }} /></div>;

  const isAdm = user.Policy?.IsAdministrator;
  const today = new Date().toISOString().split('T')[0];
  const nextYear = new Date(); nextYear.setFullYear(nextYear.getFullYear()+1);

  return (
    <div style={{ maxWidth:1200, margin:'0 auto' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <div>
          <h1><i className="fas fa-user-edit" /> Edit User: {user.Name}</h1>
          <p style={{ color:'var(--text-secondary)', marginTop:'0.5rem' }}>User ID: {userId.substring(0,8)}... • {isAdm?'Administrator':'Standard User'}</p>
        </div>
        <button className="btn btn-secondary" onClick={() => navigate('clients')}><i className="fas fa-arrow-left" /> Back to Clients</button>
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'2rem', marginBottom:'2rem' }}>
        <div className="card" style={{ gridColumn:'span 2' }}>
          <h3 style={{ marginBottom:'1rem', display:'flex', alignItems:'center', gap:'0.5rem' }}><i className="fas fa-id-card" /> User Information</h3>
          <form onSubmit={saveUserInfo}>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'1rem' }}>
              <div className="form-group">
                <label htmlFor="editUserName">Username</label>
                <input type="text" id="editUserName" className="form-control" defaultValue={user.Name} />
              </div>
              <div className="form-group">
                <label htmlFor="editUserEmail">Email Address</label>
                <input type="email" id="editUserEmail" className="form-control" defaultValue={user.Email||''} placeholder="user@example.com" />
              </div>
            </div>
            <h4 style={{ margin:'1.5rem 0 1rem', color:'var(--text-secondary)' }}>User Permissions</h4>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:'1rem', marginTop:'1rem' }}>
              <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
                <input type="checkbox" id="editUserIsAdmin" defaultChecked={isAdm} />
                <label htmlFor="editUserIsAdmin">Administrator</label>
              </div>
              <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
                <input type="checkbox" id="editUserIsDisabled" defaultChecked={user.Policy?.IsDisabled} />
                <label htmlFor="editUserIsDisabled">Disabled</label>
              </div>
              <div style={{ display:'flex', alignItems:'center', gap:'0.5rem' }}>
                <input type="checkbox" id="editUserIsHidden" defaultChecked={user.Policy?.IsHidden} />
                <label htmlFor="editUserIsHidden">Hidden</label>
              </div>
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'1rem', marginTop:'1.5rem' }}>
              <div className="form-group">
                <label htmlFor="editUserMaxStreams">Max Concurrent Streams</label>
                <input type="number" id="editUserMaxStreams" className="form-control" defaultValue={user.Policy?.MaxStreamCount||1} min={1} max={10} />
              </div>
              <div className="form-group">
                <label htmlFor="editUserMaxSessions">Max Active Sessions</label>
                <input type="number" id="editUserMaxSessions" className="form-control" defaultValue={user.Policy?.MaxActiveSessions||3} min={1} max={20} />
              </div>
            </div>
            <div style={{ marginTop:'2rem', display:'flex', gap:'1rem' }}>
              <button type="submit" className="btn btn-primary"><i className="fas fa-save" /> Save Changes</button>
              <button type="button" className="btn btn-warning" onClick={resetPassword}><i className="fas fa-key" /> Reset Password</button>
              {!isAdm && <button type="button" className="btn btn-danger" onClick={deleteAccount}><i className="fas fa-trash" /> Delete Account</button>}
            </div>
          </form>
        </div>
      </div>

      {subscription ? (
        <div className="card" style={{ marginBottom:'2rem' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1.5rem' }}>
            <h3><i className="fas fa-crown" /> Subscription Details</h3>
            <span className={`badge ${subscription.isActive?'badge-success':'badge-danger'}`}>{subscription.isActive?'ACTIVE':'EXPIRED'}</span>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(200px, 1fr))', gap:'1.5rem', marginBottom:'2rem' }}>
            <div><div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Plan</div><div style={{ fontSize:'1.2rem', fontWeight:600 }}>{subscription.planName}</div></div>
            <div><div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Price</div><div style={{ fontSize:'1.2rem', fontWeight:600, color:'var(--primary)' }}>KSh {subscription.price}</div></div>
            <div><div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Days Remaining</div><div style={{ fontSize:'1.2rem', fontWeight:600, color: subscription.daysRemaining <= 7 ? 'var(--warning)' : 'var(--success)' }}>{subscription.daysRemaining}</div></div>
            <div><div style={{ color:'var(--text-secondary)', fontSize:'0.9rem' }}>Expiry Date</div><div style={{ fontSize:'1.2rem', fontWeight:600 }}>{new Date(subscription.expiryDate).toLocaleDateString()}</div></div>
          </div>
          <h4 style={{ marginBottom:'1rem', color:'var(--text-secondary)' }}>Manage Subscription</h4>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'1rem', marginBottom:'1rem' }}>
            <div className="form-group">
              <label>Change Expiry Date</label>
              <div style={{ display:'flex', gap:'0.5rem' }}>
                <input type="date" className="form-control" value={expiryDate} min={today} max={nextYear.toISOString().split('T')[0]} onChange={e => setExpiryDate(e.target.value)} />
                <button className="btn btn-success" onClick={updateExpiryDate}><i className="fas fa-calendar-check" /> Update</button>
              </div>
            </div>
            <div>
              <label style={{ display:'block', marginBottom:'0.5rem' }}>Quick Renew</label>
              <div style={{ display:'flex', gap:'0.5rem' }}>
                <button className="btn" style={{ background:'rgba(76,175,80,0.2)', color:'var(--success)' }} onClick={() => quickRenew(7)}>+7 Days</button>
                <button className="btn" style={{ background:'rgba(76,175,80,0.3)', color:'var(--success)' }} onClick={() => quickRenew(30)}>+30 Days</button>
                <button className="btn" style={{ background:'rgba(76,175,80,0.4)', color:'var(--success)' }} onClick={() => quickRenew(90)}>+90 Days</button>
              </div>
            </div>
          </div>
          <div style={{ display:'flex', gap:'1rem', marginTop:'1rem' }}>
            <button className="btn btn-warning" onClick={() => setPage(`changePlan:${userId}`)}><i className="fas fa-exchange-alt" /> Change Plan</button>
            <button className="btn btn-danger" onClick={cancelSubscription}><i className="fas fa-ban" /> Cancel Subscription</button>
          </div>
        </div>
      ) : (
        <div className="card" style={{ marginBottom:'2rem', background:'rgba(255,152,0,0.1)', border:'1px solid var(--warning)' }}>
          <div style={{ textAlign:'center', padding:'2rem' }}>
            <i className="fas fa-exclamation-triangle fa-2x" style={{ color:'var(--warning)', marginBottom:'1rem', display:'block' }} />
            <h3 style={{ color:'var(--warning)' }}>No Active Subscription</h3>
            <p style={{ color:'var(--text-secondary)', margin:'0.5rem 0 1.5rem' }}>This user doesn't have an active subscription</p>
            <button className="btn btn-success" onClick={() => setPage(`assignSub:${userId}`)}><i className="fas fa-plus-circle" /> Assign Subscription</button>
          </div>
        </div>
      )}

      {devices.length > 0 && (
        <div className="card">
          <h3><i className="fas fa-laptop" /> Device Activity</h3>
          <div style={{ overflowX:'auto', marginTop:'1rem' }}>
            <table style={{ width:'100%', borderCollapse:'collapse' }}>
              <thead><tr>
                {['Device Name','Client','Last Active'].map(h => <th key={h} style={{ textAlign:'left', padding:'0.75rem', borderBottom:'1px solid rgba(255,255,255,0.1)' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {devices.map((d,i) => (
                  <tr key={i}>
                    <td style={{ padding:'0.75rem', borderBottom:'1px solid rgba(255,255,255,0.05)' }}>{d.name}</td>
                    <td style={{ padding:'0.75rem', borderBottom:'1px solid rgba(255,255,255,0.05)' }}><span className="badge badge-info">{d.client}</span></td>
                    <td style={{ padding:'0.75rem', borderBottom:'1px solid rgba(255,255,255,0.05)' }}>{d.lastActive}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function AssignSubPage({ userId, subscriptions, navigate, setPage, showNotification, setAppState }: {
  userId: string; subscriptions: Record<string,Subscription>; navigate: (p:string)=>void; setPage: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; setAppState: React.Dispatch<React.SetStateAction<AppState>>;
}) {
  function assignPlan(planId: string) {
    const plan = SUBSCRIPTION_PLANS[planId];
    const now = new Date();
    const expiry = new Date(now); expiry.setDate(expiry.getDate() + plan.duration);
    const subs = getStoredSubscriptions();
    subs[userId] = { planId, planName: plan.name, price: plan.price, purchaseDate: now.toISOString(), expiryDate: expiry.toISOString(), status:'active', assignedByAdmin: true };
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    setAppState(s => ({ ...s, subscriptions: subs }));
    showNotification(`✅ ${plan.name} plan assigned successfully`, 'success');
    setPage(`editUser:${userId}`);
  }
  return (
    <div style={{ maxWidth:600, margin:'0 auto' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <h1>Assign New Subscription</h1>
        <button className="btn btn-secondary" onClick={() => setPage(`editUser:${userId}`)}><i className="fas fa-arrow-left" /> Back</button>
      </div>
      <div className="pricing-grid">
        {Object.entries(SUBSCRIPTION_PLANS).map(([planId, plan]) => (
          <div key={planId} className="pricing-card">
            <h3>{plan.name}</h3>
            <div style={{ fontSize:'2.5rem', fontWeight:'bold', margin:'1rem 0', color:'var(--primary)' }}>KSh {plan.price}</div>
            <ul style={{ textAlign:'left', margin:'1.5rem 0', listStyle:'none', padding:0 }}>
              {plan.features.map(f => (
                <li key={f} style={{ marginBottom:'0.8rem', paddingLeft:'1.5rem', position:'relative' }}>
                  <i className="fas fa-check" style={{ color:'var(--success)', position:'absolute', left:0 }} />{f}
                </li>
              ))}
            </ul>
            <button className="btn btn-primary" style={{ width:'100%' }} onClick={() => assignPlan(planId)}>
              <i className="fas fa-check-circle" /> Assign {plan.name}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChangePlanPage({ userId, subscriptions, navigate, setPage, showNotification, setAppState }: {
  userId: string; subscriptions: Record<string,Subscription>; navigate: (p:string)=>void; setPage: (p:string)=>void;
  showNotification: (m:string,t?:string)=>void; setAppState: React.Dispatch<React.SetStateAction<AppState>>;
}) {
  const currentSub = getCurrentSubscription(userId, subscriptions);

  function confirmChange(planId: string) {
    if (!confirm(`Change to ${SUBSCRIPTION_PLANS[planId].name} plan?`)) return;
    const plan = SUBSCRIPTION_PLANS[planId];
    const now = new Date();
    const expiry = new Date(now); expiry.setDate(expiry.getDate() + plan.duration);
    const subs = getStoredSubscriptions();
    subs[userId] = { planId, planName: plan.name, price: plan.price, purchaseDate: now.toISOString(), expiryDate: expiry.toISOString(), status:'active' };
    localStorage.setItem('subscriptions', JSON.stringify(subs));
    setAppState(s => ({ ...s, subscriptions: subs }));
    showNotification(`✅ Changed to ${plan.name} plan`, 'success');
    setPage(`editUser:${userId}`);
  }

  return (
    <div style={{ maxWidth:600, margin:'0 auto' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'2rem' }}>
        <h1>Change Subscription Plan</h1>
        <button className="btn btn-secondary" onClick={() => setPage(`editUser:${userId}`)}><i className="fas fa-arrow-left" /> Back</button>
      </div>
      <div className="pricing-grid">
        {Object.entries(SUBSCRIPTION_PLANS).map(([planId, plan]) => {
          const isCurrent = currentSub?.planId === planId;
          return (
            <div key={planId} className={`pricing-card${isCurrent?' featured':''}`}>
              <h3>{plan.name}</h3>
              <div style={{ fontSize:'2.5rem', fontWeight:'bold', margin:'1rem 0', color:'var(--primary)' }}>KSh {plan.price}</div>
              <ul style={{ textAlign:'left', margin:'1.5rem 0', listStyle:'none', padding:0 }}>
                {plan.features.map(f => (
                  <li key={f} style={{ marginBottom:'0.8rem', paddingLeft:'1.5rem', position:'relative' }}>
                    <i className="fas fa-check" style={{ color:'var(--success)', position:'absolute', left:0 }} />{f}
                  </li>
                ))}
              </ul>
              {isCurrent ? (
                <button className="btn btn-secondary" style={{ width:'100%' }} disabled><i className="fas fa-check-circle" /> Current Plan</button>
              ) : (
                <button className="btn btn-primary" style={{ width:'100%' }} onClick={() => confirmChange(planId)}>
                  <i className="fas fa-exchange-alt" /> Switch to {plan.name}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
