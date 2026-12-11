import { Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth, RequireRole } from './auth/RequireRole';
import AppLayout from './layout/AppLayout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import CatalogPage from './pages/catalog/CatalogPage';
import ApiDetailPage from './pages/catalog/ApiDetailPage';
import DesignListPage from './pages/designs/DesignListPage';
import DesignEditorPage from './pages/designs/DesignEditorPage';
import DesignDetailPage from './pages/designs/DesignDetailPage';
import PublishingPage from './pages/publishing/PublishingPage';
import DevRequestListPage from './pages/devrequests/DevRequestListPage';
import DevRequestFormPage from './pages/devrequests/DevRequestFormPage';
import DevRequestDetailPage from './pages/devrequests/DevRequestDetailPage';
import OnboardingListPage from './pages/onboarding/OnboardingListPage';
import OnboardingWizardPage from './pages/onboarding/OnboardingWizardPage';
import OnboardingDetailPage from './pages/onboarding/OnboardingDetailPage';
import MyAppsPage from './pages/sandbox/MyAppsPage';
import ConsumerRequestsPage, { ConsumerRequestDetailPage } from './pages/sandbox/ConsumerRequestsPage';
import GuidelinesPage from './pages/governance/GuidelinesPage';
import RulesetPage from './pages/admin/RulesetPage';
import TemplatesPage from './pages/admin/TemplatesPage';
import UsersPage from './pages/admin/UsersPage';
import AuditPage from './pages/admin/AuditPage';
import IntegrationHealthPage from './pages/admin/IntegrationHealthPage';
import NotificationsPage from './pages/NotificationsPage';
import SpecGenListPage from './pages/specgen/SpecGenListPage';
import SpecGenWizardPage from './pages/specgen/SpecGenWizardPage';
import SpecGenJobPage from './pages/specgen/SpecGenJobPage';

export default function App() {
  return (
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
        <Route path="admin/audit" element={<RequireRole roles={['ADMIN', 'SECURITY']}><AuditPage /></RequireRole>} />
        <Route path="notifications" element={<NotificationsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
