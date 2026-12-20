import { Link, NavLink } from 'react-router-dom';
import { MessageCircle, Phone, Settings, UserRound, UsersRound } from 'lucide-react';
import Avatar from './Avatar';
import { useAuth } from '../context/AuthContext';

const navigationItems = [
  { to: '/', label: 'Chats', icon: MessageCircle, end: true },
  { to: '/groups', label: 'Groups', icon: UsersRound },
  { to: '/calls', label: 'Calls', icon: Phone },
  { to: '/contacts', label: 'Contacts', icon: UserRound },
  { to: '/settings', label: 'Settings', icon: Settings }
];

export default function WorkspaceNavigation() {
  const { user } = useAuth();

  return (
    <nav className="workspace-nav" aria-label="Primary navigation">
      {navigationItems.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) => `workspace-nav-link${isActive ? ' is-active' : ''}`}
          aria-label={label}
        >
          <span className="workspace-nav-icon"><Icon size={20} aria-hidden="true" /></span>
          <span className="workspace-nav-label">{label}</span>
        </NavLink>
      ))}
      <Link
        to="/settings/account"
        className="workspace-nav-link workspace-nav-profile"
        aria-label="Open profile details"
        title="Profile"
      >
        <span className="workspace-nav-icon"><Avatar user={user} size="md" /></span>
        <span className="workspace-nav-label">Profile</span>
      </Link>
    </nav>
  );
}
