import React from 'react';

interface AgnusMarkProps {
  size?: number;
  className?: string;
}

export const AgnusMark: React.FC<AgnusMarkProps> = ({ size = 28, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="32" cy="32" r="23" stroke="var(--agnus-accent)" strokeWidth="2.4" />
      <path
        d="M32 18.5C29 25 28.4 31.5 30.3 38.2C30.8 40 31.4 41.6 32 42.8C32.6 41.6 33.2 40 33.7 38.2C35.6 31.5 35 25 32 18.5Z"
        fill="var(--agnus-accent)"
      />
      <line x1="32" y1="24" x2="32" y2="43.5" stroke="#000000" strokeWidth="1" strokeLinecap="round" />
      <line x1="32" y1="42" x2="32" y2="54.5" stroke="var(--agnus-accent)" strokeWidth="1.6" />
    </svg>
  );
};
