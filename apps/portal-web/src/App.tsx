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
const ErrorCataloguePage = lazy(() => import('./pages/errors/ErrorCataloguePage'));
const ErrorEditorPage = lazy(() => import('./pages/errors/ErrorEditorPage'));
const ErrorDetailPage = lazy(() => import('./pages/errors/ErrorDetailPage'));
const ErrorSystemsPage = lazy(() => import('./pages/errors/ErrorSystemsPage'));
const ErrorTasksPage = lazy(() => import('./pages/errors/ErrorTasksPage').then((m) => ({ default: m.ErrorTasksPage })));
const ErrorTaskDetailPage = lazy(() => import('./pages/errors/ErrorTasksPage').then((m) => ({ default: m.ErrorTaskDetailPage })));
const ErrorDeploymentsPage = lazy(() => import('./pages/errors/ErrorDeploymentsPage'));
const ErrorDeploymentDetailPage = lazy(() => import('./pages/errors/ErrorDeploymentsPage').then((m) => ({ default: m.ErrorDeploymentDetailPage })));
const TrafficTiersPage = lazy(() => import('./pages/traffic/TrafficTiersPage'));
const ProxyLimitsListPage = lazy(() => import('./pages/traffic/ProxyLimitsPage'));
const ProxyLimitsDetailPage = lazy(() => import('./pages/traffic/ProxyLimitsPage').then((m) => ({ default: m.ProxyLimitsDetailPage })));
const ConsumerLimitsPage = lazy(() => import('./pages/traffic/ConsumerLimitsPage'));
const TrafficTaskPage = lazy(() => import('./pages/traffic/ConsumerLimitsPage').then((m) => ({ default: m.TrafficTaskPage })));
const ConsumerLimitEditorPage = lazy(() => import('./pages/traffic/ConsumerLimitEditorPage'));
const ConsumerLimitDetailPage = lazy(() => import('./pages/traffic/ConsumerLimitDetailPage'));
const TrafficDeploymentsPage = lazy(() => import('./pages/traffic/TrafficDeploymentsPage'));
const TrafficDeploymentDetailPage = lazy(() => import('./pages/traffic/TrafficDeploymentsPage').then((m) => ({ default: m.TrafficDeploymentDetailPage })));
const MyLimitsPage = lazy(() => import('./pages/traffic/MyLimitsPage'));
const AppUsagePage = lazy(() => import('./pages/usage/AppUsagePage'));
const ObservabilityPage = lazy(() => import('./pages/observability/ObservabilityPage'));
const ObservabilityDeploymentDetailPage = lazy(() => import('./pages/observability/ObservabilityPage').then((m) => ({ default: m.ObservabilityDeploymentDetailPage })));
const SecurityPage = lazy(() => import('./pages/security/SecurityPage'));
const SecurityDeploymentDetailPage = lazy(() => import('./pages/security/SecurityPage').then((m) => ({ default: m.SecurityDeploymentDetailPage })));
const SqlInjectionPage = lazy(() => import('./pages/security/SqlInjectionPage'));
const SqliDeploymentDetailPage = lazy(() => import('./pages/security/SqlInjectionPage').then((m) => ({ default: m.SqliDeploymentDetailPage })));
const TestingPage = lazy(() => import('./pages/testing/TestingPage'));
const InventoryPage = lazy(() => import('./pages/inventory/InventoryPage'));
const PatternsPage = lazy(() => import('./pages/patterns/PatternsPage'));
const PatternDetailPage = lazy(() => import('./pages/patterns/PatternsPage').then((m) => ({ default: m.PatternDetailPage })));
const DesignGovernancePage = lazy(() => import('./pages/designgov/DesignGovernancePage'));
const DataGovernancePage = lazy(() => import('./pages/data/DataGovernancePage'));
const DataDeploymentDetailPage = lazy(() => import('./pages/data/DataGovernancePage').then((m) => ({ default: m.DataDeploymentDetailPage })));
const EnvironmentsPage = lazy(() => import('./pages/config/EnvironmentsPage'));
const SecretsPage = lazy(() => import('./pages/config/EnvironmentsPage').then((m) => ({ default: m.SecretsPage })));
const ApiConfigListPage = lazy(() => import('./pages/config/ApiConfigPage'));
const ApiConfigPage = lazy(() => import('./pages/config/ApiConfigPage').then((m) => ({ default: m.ApiConfigPage })));
const ConfigChangeDetailPage = lazy(() => import('./pages/config/ApiConfigPage').then((m) => ({ default: m.ConfigChangeDetailPage })));
const DriftPage = lazy(() => import('./pages/config/DriftPage'));
const DriftDetailPage = lazy(() => import('./pages/config/DriftPage').then((m) => ({ default: m.DriftDetailPage })));
const KvmConfigPage = lazy(() => import('./pages/kvmconfig/KvmConfigPage'));
const KvmDeploymentsPage = lazy(() => import('./pages/kvmconfig/KvmDeploymentsPage'));
const KvmDeploymentDetailPage = lazy(() => import('./pages/kvmconfig/KvmDeploymentsPage').then((m) => ({ default: m.KvmDeploymentDetailPage })));
const ReleasesPage = lazy(() => import('./pages/releases/ReleasesPage'));
const ReleaseRequestsPage = lazy(() => import('./pages/releases/ReleasesPage').then((m) => ({ default: m.ReleaseRequestsPage })));
const ApiReleasesPage = lazy(() => import('./pages/releases/ApiReleasesPage'));
const ReleaseRequestPage = lazy(() => import('./pages/releases/ReleaseRequestPage'));
const ReleasePolicyPage = lazy(() => import('./pages/releases/ReleasePolicyPage'));
/** F4 traffic framework roles (mirror services/portal-api/src/modules/traffic/traffic.service.ts) */
const TRF_STAFF = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'DESIGNER'] as const;
const TRF_LIMIT_EDIT = ['PRODUCT_OWNER', 'ARCHITECT', 'DEVELOPER', 'SECURITY'] as const;
const ERR_VIEW = ['DESIGNER', 'DEVELOPER', 'REVIEWER', 'APPROVER', 'SECURITY', 'OPS', 'ARCHITECT'] as const;
/** F5: everybody on the API team reads; OPS / ARCHITECT change settings and deploy (checked on the page and the API) */
const OBS_STAFF = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DATA', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'PUBLISHER'] as const;
/** F2: everybody on the API team reads security profiles, coverage and exceptions */
const SEC_STAFF = ['SECURITY', 'ARCHITECT', 'OPS', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'DESIGNER', 'APPROVER'] as const;
/** F3: everybody on the API team reads the field catalogue, class policies and coverage; DATA owns them (services/portal-api/src/modules/data/data.standard.ts) */
const TEST_STAFF = ['TESTER', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'DESIGNER', 'APPROVER', 'OPS', 'PRODUCT_OWNER', 'ARCHITECT', 'DATA'] as const;
const LIFECYCLE_STAFF = ['PRODUCT_OWNER', 'DESIGNER', 'APPROVER', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'OPS', 'DATA', 'SECURITY', 'TESTER', 'PUBLISHER'] as const;
const PAT_STAFF = ['DEVELOPER', 'REVIEWER', 'ARCHITECT', 'SECURITY', 'DATA', 'OPS', 'DESIGNER', 'APPROVER', 'PRODUCT_OWNER'] as const;
const DG_STAFF = ['DESIGNER', 'APPROVER', 'ARCHITECT', 'SECURITY', 'DATA', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'OPS'] as const;
const DATA_STAFF = ['DATA', 'SECURITY', 'ARCHITECT', 'OPS', 'DESIGNER', 'APPROVER', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER'] as const;
/** F7: every staff role that works with configuration reads; the API checks who changes what */
const CFG_STAFF = ['OPS', 'ARCHITECT', 'DEVELOPER', 'REVIEWER', 'SECURITY', 'PRODUCT_OWNER'] as const;
/** F8 releases: the same staff roles read (services/portal-api/src/modules/releases/release.standard.ts) */
const REL_STAFF = [...CFG_STAFF, 'TESTER'] as const;
const ERR_EDIT = ['DESIGNER', 'DEVELOPER'] as const;
/** SQL injection protection (services/portal-api/src/modules/sqli/sqli.standard.ts) */
const SQLI_STAFF = ['DEVELOPER', 'REVIEWER', 'SECURITY', 'ARCHITECT', 'OPS', 'TESTER', 'APPROVER', 'PRODUCT_OWNER'] as const;
/** Configuration management: environment KVM entries (services/portal-api/src/modules/kvmconfig/kvmconfig.standard.ts) */
const KVC_STAFF = ['DEVELOPER', 'OPS', 'ARCHITECT', 'REVIEWER', 'SECURITY', 'TESTER'] as const;
const STAFF = ['DESIGNER', 'APPROVER', 'SECURITY', 'DEVELOPER', 'REVIEWER', 'PRODUCT_OWNER', 'PUBLISHER', 'DATA'] as const;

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

        <Route path="errors" element={<RequireRole roles={[...ERR_VIEW]}><ErrorCataloguePage /></RequireRole>} />
        <Route path="errors/new" element={<RequireRole roles={[...ERR_EDIT]}><ErrorEditorPage /></RequireRole>} />
        <Route path="errors/tasks" element={<RequireRole roles={[...ERR_VIEW]}><ErrorTasksPage /></RequireRole>} />
        <Route path="errors/tasks/:task" element={<RequireRole roles={[...ERR_VIEW]}><ErrorTaskDetailPage /></RequireRole>} />
        <Route path="errors/:id" element={<RequireRole roles={[...ERR_VIEW]}><ErrorDetailPage /></RequireRole>} />
        <Route path="errors/:id/edit" element={<RequireRole roles={[...ERR_EDIT]}><ErrorEditorPage /></RequireRole>} />
        <Route path="error-systems" element={<RequireRole roles={[...ERR_VIEW]}><ErrorSystemsPage /></RequireRole>} />
        <Route path="error-deployments" element={<RequireRole roles={[...ERR_VIEW]}><ErrorDeploymentsPage /></RequireRole>} />
        <Route path="error-deployments/:id" element={<RequireRole roles={[...ERR_VIEW]}><ErrorDeploymentDetailPage /></RequireRole>} />
        <Route path="traffic/tiers" element={<TrafficTiersPage />} />
        <Route path="traffic/proxies" element={<RequireRole roles={[...TRF_STAFF]}><ProxyLimitsListPage /></RequireRole>} />
        <Route path="traffic/proxies/:proxy" element={<RequireRole roles={[...TRF_STAFF]}><ProxyLimitsDetailPage /></RequireRole>} />
        <Route path="traffic/consumers" element={<RequireRole roles={[...TRF_STAFF]}><ConsumerLimitsPage /></RequireRole>} />
        <Route path="traffic/consumers/new" element={<RequireRole roles={[...TRF_LIMIT_EDIT]}><ConsumerLimitEditorPage /></RequireRole>} />
        <Route path="traffic/consumers/:id" element={<ConsumerLimitDetailPage />} />
        <Route path="traffic/consumers/:id/edit" element={<RequireRole roles={[...TRF_LIMIT_EDIT]}><ConsumerLimitEditorPage /></RequireRole>} />
        <Route path="traffic/tasks/:task" element={<RequireRole roles={[...TRF_STAFF]}><TrafficTaskPage /></RequireRole>} />
        <Route path="traffic/deployments" element={<RequireRole roles={[...TRF_STAFF]}><TrafficDeploymentsPage /></RequireRole>} />
        <Route path="traffic/deployments/:id" element={<RequireRole roles={[...TRF_STAFF]}><TrafficDeploymentDetailPage /></RequireRole>} />
        <Route path="traffic/my-limits" element={<MyLimitsPage />} />
        <Route path="usage" element={<AppUsagePage />} />
        <Route path="observability" element={<RequireRole roles={[...OBS_STAFF]}><ObservabilityPage /></RequireRole>} />
        <Route path="observability/deployments/:id" element={<RequireRole roles={[...OBS_STAFF]}><ObservabilityDeploymentDetailPage /></RequireRole>} />
        <Route path="security" element={<RequireRole roles={[...SEC_STAFF]}><SecurityPage /></RequireRole>} />
        <Route path="security/exceptions" element={<RequireRole roles={[...SEC_STAFF]}><SecurityPage defaultTab="exceptions" /></RequireRole>} />
        <Route path="security/deployments/:id" element={<RequireRole roles={[...SEC_STAFF]}><SecurityDeploymentDetailPage /></RequireRole>} />
        <Route path="security/sql-injection" element={<RequireRole roles={[...SQLI_STAFF]}><SqlInjectionPage /></RequireRole>} />
        <Route path="security/sql-injection/deployments/:id" element={<RequireRole roles={[...SQLI_STAFF]}><SqliDeploymentDetailPage /></RequireRole>} />
        <Route path="testing" element={<RequireRole roles={[...TEST_STAFF]}><TestingPage /></RequireRole>} />
        <Route path="inventory" element={<RequireRole roles={[...LIFECYCLE_STAFF]}><InventoryPage /></RequireRole>} />
        <Route path="patterns" element={<RequireRole roles={[...PAT_STAFF]}><PatternsPage /></RequireRole>} />
        <Route path="patterns/:name" element={<RequireRole roles={[...PAT_STAFF]}><PatternDetailPage /></RequireRole>} />
        <Route path="design-governance" element={<RequireRole roles={[...DG_STAFF]}><DesignGovernancePage /></RequireRole>} />
        <Route path="data" element={<RequireRole roles={[...DATA_STAFF]}><DataGovernancePage /></RequireRole>} />
        <Route path="data/catalogue" element={<RequireRole roles={[...DATA_STAFF]}><DataGovernancePage defaultTab="catalogue" /></RequireRole>} />
        <Route path="data/deployments/:id" element={<RequireRole roles={[...DATA_STAFF]}><DataDeploymentDetailPage /></RequireRole>} />
        <Route path="config/environments" element={<RequireRole roles={[...CFG_STAFF]}><EnvironmentsPage /></RequireRole>} />
        <Route path="config/apis" element={<RequireRole roles={[...CFG_STAFF]}><ApiConfigListPage /></RequireRole>} />
        <Route path="config/apis/:proxy" element={<RequireRole roles={[...CFG_STAFF]}><ApiConfigPage /></RequireRole>} />
        <Route path="config/changes/:id" element={<RequireRole roles={[...CFG_STAFF]}><ConfigChangeDetailPage /></RequireRole>} />
        <Route path="config/drift" element={<RequireRole roles={[...CFG_STAFF]}><DriftPage /></RequireRole>} />
        <Route path="config/drift/:id" element={<RequireRole roles={[...CFG_STAFF]}><DriftDetailPage /></RequireRole>} />
        <Route path="config/secrets" element={<RequireRole roles={[...CFG_STAFF]}><SecretsPage /></RequireRole>} />
        <Route path="kvm-config" element={<RequireRole roles={[...KVC_STAFF]}><KvmConfigPage /></RequireRole>} />
        <Route path="kvm-config/deployments" element={<RequireRole roles={[...KVC_STAFF]}><KvmDeploymentsPage /></RequireRole>} />
        <Route path="kvm-config/deployments/:id" element={<RequireRole roles={[...KVC_STAFF]}><KvmDeploymentDetailPage /></RequireRole>} />
        <Route path="releases" element={<RequireRole roles={[...REL_STAFF]}><ReleasesPage /></RequireRole>} />
        <Route path="releases/requests" element={<RequireRole roles={[...REL_STAFF]}><ReleaseRequestsPage /></RequireRole>} />
        <Route path="releases/requests/:id" element={<RequireRole roles={[...REL_STAFF]}><ReleaseRequestPage /></RequireRole>} />
        <Route path="releases/apis/:proxy" element={<RequireRole roles={[...REL_STAFF]}><ApiReleasesPage /></RequireRole>} />
        <Route path="releases/policy" element={<RequireRole roles={[...REL_STAFF]}><ReleasePolicyPage /></RequireRole>} />
        <Route path="admin/rulesets" element={<RequireRole roles={['ARCHITECT', 'APPROVER', 'SECURITY']}><RulesetPage /></RequireRole>} />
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
