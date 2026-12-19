import { NavLink } from 'react-router-dom';
import { MessageCircle, Phone, Settings, UsersRound } from 'lucide-react';

const navigationItems = [
  { to: '/', label: 'Chats', icon: MessageCircle, end: true },
  { to: '/calls', label: 'Calls', icon: Phone },
  { to: '/contacts', label: 'Contacts', icon: UsersRound },
  { to: '/settings', label: 'Settings', icon: Settings }
];

export default function WorkspaceNavigation() {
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
    </nav>
  );
}
