// NavItem: Main sidebar link.
import { Tooltip } from '@base-ui/react/tooltip';
import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Tone } from '../../styles/tones.ts';
import { Count } from '../Count/Count.tsx';
import styles from './NavItem.module.css';

export interface NavItemProps {
  to: LinkProps['to'];
  icon: ReactNode;
  label: string;
  // Unread or pending work. Hidden when 0.
  count?: number;
  // The count's color while the link isn't the current page.
  countTone?: Tone;
}

// Active state comes from the router: the link gets aria-current="page".
export function NavItem({ to, icon, label, count, countTone = 'danger' }: NavItemProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={250}
        render={
          <Link
            to={to}
            aria-label={label}
            aria-description={count ? String(count) : undefined}
            className={styles.item}
            activeProps={{ className: styles.active }}
          >
            {({ isActive }) => (
              <span className={styles.icon} aria-hidden="true">
                {icon}
                {count ? (
                  <Count
                    className={styles.badge}
                    value={count}
                    max={99}
                    tone={isActive ? 'accent' : countTone}
                  />
                ) : null}
              </span>
            )}
          </Link>
        }
      />
      <Tooltip.Portal>
        <Tooltip.Positioner className={styles.positioner} side="right" sideOffset={12}>
          <Tooltip.Popup role="tooltip" className={styles.tooltip}>
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
