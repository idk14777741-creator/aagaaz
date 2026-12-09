import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ConfigProvider } from './lib/config';
import { Experience } from './experience/Experience';
import { PassPage } from './ticket/PassPage';
import { AdminApp } from './admin/AdminApp';
import { NotFound } from './components/NotFound';

export default function App() {
  return (
    <ConfigProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Experience />} />
          <Route path="/t/:token" element={<PassPage />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </ConfigProvider>
  );
}
