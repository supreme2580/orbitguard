import { Routes, Route, Navigate } from 'react-router-dom';
import { Layout } from './app/Layout';
import { MissionControl } from './pages/MissionControl';
import { CreateMission } from './pages/CreateMission';
import { MissionApproval } from './pages/MissionApproval';
import { MissionDetail } from './pages/MissionDetail';
import { ServicesPage } from './pages/ServicesPage';
import { ActivityPage } from './pages/ActivityPage';
import { SettingsPage } from './pages/SettingsPage';

function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Navigate to="/missions" replace />} />
        <Route path="missions" element={<MissionControl />} />
        <Route path="missions/new" element={<CreateMission />} />
        <Route path="missions/:id/approval" element={<MissionApproval />} />
        <Route path="missions/:id" element={<MissionDetail />} />
        <Route path="services" element={<ServicesPage />} />
        <Route path="activity" element={<ActivityPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}

export default App;
