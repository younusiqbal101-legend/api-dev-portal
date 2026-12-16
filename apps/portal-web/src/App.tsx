import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Spin } from 'antd';
import { RequireAuth, RequireRole } from './auth/RequireRole';
import AppLayout from './layout/AppLayout';
import LoginPage from './pages/LoginPage';

// Every page except the login page and the shell is loaded when it is first opened (smaller first download).
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const CatalogPage = lazy(() => import('./pages/catalog/CatalogPage'));
const ApiDetailPage = lazy(() => import('./pages/catalog/ApiDetailPage'));
const DesignListPage = lazy(() => import('./pages/designs/DesignListPage'));
const DesignEditorPage = lazy(() => import('./pages/designs/DesignEditorPage'));
const DesignDetailPage = lazy(() => import('./pages/designs/DesignDetailPage'));
const PublishingPage = lazy(() => import('./pages/publishing/PublishingPage'));
const DevRequestListPage = lazy(() => import('./pages/devrequests/DevRequestListPage'));
const DevRequestFormPage = lazy(() => import('./pages/devrequests/DevRequestFormPage'));
const DevRequestDetailPage = lazy(() => import('./pages/devrequests/DevRequestDetailPage'));
const OnboardingListPage = lazy(() => import('./pages/onboarding/OnboardingListPage'));
const OnboardingWizardPage = lazy(() => import('./pages/onboarding/OnboardingWizardPage'));
const OnboardingDetailPage = lazy(() => import('./pages/onboarding/OnboardingDetailPage'));
const MyAppsPage = lazy(() => import('./pages/sandbox/MyAppsPage'));
const ConsumerRequestsPage = lazy(() => import('./pages/sandbox/ConsumerRequestsPage'));
const ConsumerRequestDetailPage = lazy(() => import('./pages/sandbox/ConsumerRequestsPage').then((m) => ({ default: m.ConsumerRequestDetailPage })));
const GuidelinesPage = lazy(() => import('./pages/governance/GuidelinesPage'));
const RulesetPage = lazy(() => import('./pages/admin/RulesetPage'));
const TemplatesPage = lazy(() => import('./pages/admin/TemplatesPage'));
const UsersPage = lazy(() => import('./pages/admin/UsersPage'));
const AuditPage = lazy(() => import('./pages/admin/AuditPage'));
const IntegrationHealthPage = lazy(() => import('./pages/admin/IntegrationHealthPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const SpecGenListPage = lazy(() => import('./pages/specgen/SpecGenListPage'));
const SpecGenWizardPage = lazy(() => import('./pages/specgen/SpecGenWizardPage'));
const SpecGenJobPage = lazy(() => import('./pages/specgen/SpecGenJobPage'));
const AnalyticsPage = lazy(() => import('./pages/admin/AnalyticsPage'));
const LifecyclePage = lazy(() => import('./pages/lifecycle/LifecyclePage'));
const STAFF = ['DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] as const;

const PageLoading = () => <div style={{ display: 'grid', placeItems: 'center', padding: 64 }}><Spin /></div>;

export default function App() {
  return (
    <Suspense fallback={<PageLoading />}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="catalog" element={<CatalogPage />} />
        <Route path="catalog/:id" element={<ApiDetailPage />} />
        <Route path="guidelines" element={<GuidelinesPage />} />
        <Route path="lifecycle" element={<RequireRole roles={[...STAFF]}><LifecyclePage /></RequireRole>} />
        <Route path="lifecycle/:designId" element={<RequireRole roles={[...STAFF]}><LifecyclePage /></RequireRole>} />

        <Route path="designs" element={<DesignListPage />} />
        <Route path="designs/new" element={<RequireRole roles={['DESIGNER']}><DesignEditorPage /></RequireRole>} />
        <Route path="designs/:id" element={<DesignDetailPage />} />
        <Route path="publishing" element={<RequireRole roles={['DESIGNER', 'PUBLISHER']}><PublishingPage /></RequireRole>} />
        <Route path="designs/:id/edit" element={<RequireRole roles={['DESIGNER']}><DesignEditorPage /></RequireRole>} />

        <Route path="yaml-generator" element={<RequireRole roles={['DESIGNER']}><SpecGenListPage /></RequireRole>} />
        <Route path="yaml-generator/new" element={<RequireRole roles={['DESIGNER']}><SpecGenWizardPage /></RequireRole>} />
        <Route path="yaml-generator/:id" element={<RequireRole roles={['DESIGNER']}><SpecGenJobPage /></RequireRole>} />

        <Route path="dev-requests" element={<RequireRole roles={['DEVELOPER', 'REVIEWER', 'APPROVER']}><DevRequestListPage /></RequireRole>} />
        <Route path="dev-requests/:id" element={<DevRequestDetailPage />} />
        <Route path="dev-requests/:id/edit" element={<RequireRole roles={['DEVELOPER']}><DevRequestFormPage /></RequireRole>} />

        <Route path="onboarding" element={<OnboardingListPage />} />
        <Route path="onboarding/new" element={<OnboardingWizardPage />} />
        <Route path="onboarding/:id" element={<OnboardingDetailPage />} />
        <Route path="my-apps" element={<MyAppsPage />} />
        <Route path="consumer-requests" element={<ConsumerRequestsPage />} />
        <Route path="consumer-requests/:id" element={<ConsumerRequestDetailPage />} />

        <Route path="admin/rulesets" element={<RequireRole roles={['APPROVER', 'SECURITY']}><RulesetPage /></RequireRole>} />
        <Route path="admin/templates" element={<RequireRole roles={['APPROVER']}><TemplatesPage /></RequireRole>} />
        <Route path="admin/users" element={<RequireRole roles={['ADMIN']}><UsersPage /></RequireRole>} />
        <Route path="admin/integrations" element={<RequireRole roles={['ADMIN']}><IntegrationHealthPage /></RequireRole>} />
        <Route path="admin/analytics" element={<RequireRole roles={['ADMIN']}><AnalyticsPage /></RequireRole>} />
        <Route path="admin/audit" element={<RequireRole roles={['ADMIN', 'SECURITY']}><AuditPage /></RequireRole>} />
        <Route path="notifications" element={<NotificationsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
