import { UserRound } from 'lucide-react';

export default function Avatar({ user, size = 'md', className = '' }) {
  return (
    <div className={`avatar avatar-${size} ${className}`} aria-label={user?.displayName ?? 'Profile'}>
      {user?.profilePicture
        ? <img src={user.profilePicture} alt="" />
        : <span>{user?.displayName?.trim()?.[0]?.toUpperCase() ?? <UserRound size={20} />}</span>}
    </div>
  );
}
