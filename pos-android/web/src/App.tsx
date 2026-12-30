import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { I18nProvider, useI18n } from './i18n';
import { UiProvider } from './components/ui';
import { Loader } from './components/Brand';
import { OfflineNotice } from './components/OfflineNotice';
import { ApkUpdateScreen } from './components/AndroidApp';
import { UpdateScreen } from './components/UpdateScreen';
import { AppLayout } from './layouts/AppLayout';
import { LoginPage } from './pages/Login';
import { ResetPasswordPage } from './pages/ResetPassword';
import { OrderEntryPage } from './pages/OrderEntry';
import { BillPage } from './pages/Bill';
import { OrdersPage } from './pages/Orders';
import { SettingsPage } from './pages/Settings';

// Admin-only / heavy pages are code-split so waiter phones load less.
const DashboardPage = lazy(() => import('./pages/Dashboard'));
const ReportsPage = lazy(() => import('./pages/Reports'));
const ExpensesPage = lazy(() => import('./pages/Expenses'));
const MenuPage = lazy(() => import('./pages/Menu'));
const UsersPage = lazy(() => import('./pages/Users'));
const HistoryPage = lazy(() => import('./pages/History'));
const CashBookPage = lazy(() => import('./pages/CashBook'));
const ChecksPage = lazy(() => import('./pages/Checks'));
const DeletedPage = lazy(() => import('./pages/Deleted'));
const ShiftPage = lazy(() => import('./pages/Shift'));

function Guard({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  const { t } = useI18n();
  if (loading) return <Loader full label={t('loader.startup')} />;
  if (!user) return <Navigate to="/login" replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/new" replace />;
  return <>{children}</>;
}

function Home() {
  const { user } = useAuth();
  return <Navigate to={user?.role === 'admin' ? '/dashboard' : '/new'} replace />;
}

function SwitchingOverlay() {
  const { switching, t } = useI18n();
  return switching ? <Loader full label={t('lang.switching')} /> : null;
}

export default function App() {
  const { t } = useI18n();
  return (
    <BrowserRouter>
      <SwitchingOverlay />
      <OfflineNotice />
      <UpdateScreen />
      <ApkUpdateScreen />
      <Suspense fallback={<Loader label={t('loader.loading')} />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route element={<Guard><AppLayout /></Guard>}>
            <Route index element={<Home />} />
            <Route path="new" element={<OrderEntryPage />} />
            <Route path="order/*" element={<Navigate to="/new" replace />} />
            <Route path="tables" element={<Navigate to="/new" replace />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:id" element={<BillPage />} />
            <Route path="reports" element={<Guard admin><ReportsPage /></Guard>} />
            <Route path="shift" element={<ShiftPage />} />
            <Route path="expenses" element={<ExpensesPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="settings/:section" element={<SettingsPage />} />
            <Route path="cash" element={<Guard admin><CashBookPage /></Guard>} />
            <Route path="checks" element={<Guard admin><ChecksPage /></Guard>} />
            <Route path="deleted" element={<Guard admin><DeletedPage /></Guard>} />
            <Route path="dashboard" element={<Guard admin><DashboardPage /></Guard>} />
            <Route path="menu" element={<Guard admin><MenuPage /></Guard>} />
            <Route path="users" element={<Guard admin><UsersPage /></Guard>} />
            <Route path="history" element={<Guard admin><HistoryPage /></Guard>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export function Root() {
  return (
    <I18nProvider>
      <UiProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiProvider>
    </I18nProvider>
  );
}
