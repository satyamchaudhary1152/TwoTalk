import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { registerSW } from 'virtual:pwa-register';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import AuthenticatedApp from './components/AuthenticatedApp';
import ConversationListPage from './pages/ConversationListPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ChatPage from './pages/ChatPage';
import SettingsPage from './pages/SettingsPage';
import CallsPage from './pages/CallsPage';
import ContactsPage from './pages/ContactsPage';
import GroupsPage from './pages/GroupsPage';
import GroupJoinPage from './pages/GroupJoinPage';
import GroupChatPage from './pages/GroupChatPage';
import { getSavedTheme, THEMES } from './utils/themes';
import './styles/index.css';

const initialTheme = getSavedTheme();
document.documentElement.dataset.theme = initialTheme;
document.querySelector('meta[name="theme-color"]')?.setAttribute(
  'content',
  THEMES.find((theme) => theme.id === initialTheme)?.color ?? '#191824'
);

registerSW({ immediate: true });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/" element={<ProtectedRoute><AuthenticatedApp /></ProtectedRoute>}>
            <Route index element={<ConversationListPage />} />
            <Route path="chat/:conversationId" element={<ChatPage />} />
            <Route path="calls" element={<CallsPage />} />
            <Route path="contacts" element={<ContactsPage />} />
            <Route path="groups" element={<GroupsPage />} />
            <Route path="groups/join/:token" element={<GroupJoinPage />} />
            <Route path="groups/:groupId" element={<GroupChatPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="settings/:category" element={<SettingsPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <Toaster
          position="top-center"
          toastOptions={{
            duration: 3500,
            style: {
              background: 'var(--surface-raised)',
              color: 'var(--text)',
              border: '1px solid var(--line)',
              borderRadius: '12px',
              fontSize: '14px',
              boxShadow: '0 10px 28px rgba(13, 10, 26, .16)'
            }
          }}
        />
      </BrowserRouter>
    </AuthProvider>
  </React.StrictMode>
);
