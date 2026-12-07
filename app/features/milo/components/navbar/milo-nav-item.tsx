import { type NavSection, type NavSubItem } from '../../lib/nav-config';
import { matchLength } from '../../lib/use-active-section';
import { Icon } from '@datum-cloud/datum-ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@datum-cloud/datum-ui/popover';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';

const dropdownItemClass =
  'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors';
const dropdownIdleClass = 'text-white/80 hover:bg-white/10 hover:text-white';
const dropdownActiveClass = 'bg-white/15 font-medium text-white';

/**
 * Whether a collapsible entry (a plugin nav entry with `items`) is active: on
 * every page its `match` spans, not just at its own link. The dropdown lists
 * the entry, never its children, so it stands for the whole group.
 */
function isGroupItemActive(item: NavSubItem, pathname: string): boolean {
  return Boolean(item.match && matchLength(pathname, item.match) > 0);
}

/**
 * One dropdown entry. A leaf keeps `NavLink`'s own match for both the
 * highlight and `aria-current`. A collapsible entry is a plain `Link` whose
 * highlight and `aria-current` both come from {@link isGroupItemActive}:
 * `NavLink` would set `aria-current` from its `href` prefix alone, which
 * disagrees with the highlight when the entry's `path` is not the mount root.
 */
function DropdownItem({ item, onNavigate }: { item: NavSubItem; onNavigate: () => void }) {
  const { pathname } = useLocation();
  const body = (
    <>
      {item.icon && <Icon icon={item.icon} className="shrink-0 text-white/60" />}
      <span className="truncate">{item.label}</span>
    </>
  );

  if (item.children?.length) {
    const active = isGroupItemActive(item, pathname);
    return (
      <Link
        to={item.href ?? ''}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        className={cn(dropdownItemClass, active ? dropdownActiveClass : dropdownIdleClass)}>
        {body}
      </Link>
    );
  }

  return (
    <NavLink
      to={item.href ?? ''}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(dropdownItemClass, isActive ? dropdownActiveClass : dropdownIdleClass)
      }>
      {body}
    </NavLink>
  );
}

interface MiloNavItemProps {
  section: NavSection;
  active: boolean;
}

/**
 * One top-level section in the global navbar. Clicking navigates to the section;
 * hovering opens a dropdown of its sub-items (mirrors the left sub-nav rail). The
 * dropdown uses a Popover (portaled) so it isn't clipped by the nav's horizontal
 * overflow scroll.
 */
export function MiloNavItem({ section, active }: MiloNavItemProps) {
  const hasDropdown = section.navbarDropdown !== false && (section.subNav?.groups.length ?? 0) > 0;
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openNow = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
  };
  // Small delay so the pointer can travel from the trigger to the panel (and
  // across the sideOffset gap) without the dropdown closing.
  const closeSoon = () => {
    closeTimer.current = setTimeout(() => setOpen(false), 120);
  };

  useEffect(() => () => void (closeTimer.current && clearTimeout(closeTimer.current)), []);

  const link = (
    <NavLink
      to={section.href}
      onMouseEnter={hasDropdown ? openNow : undefined}
      onMouseLeave={hasDropdown ? closeSoon : undefined}
      onClick={() => setOpen(false)}
      className={cn(
        'flex items-center rounded-[3px] border border-transparent px-2 py-1.5 whitespace-nowrap transition-colors',
        active || open ? 'bg-card text-primary' : 'text-foreground hover:bg-card hover:text-primary'
      )}>
      <Text weight="medium">{section.label}</Text>
      {hasDropdown && (
        <ChevronDown
          className={cn('ml-1 size-3.5 opacity-60 transition-transform', open && 'rotate-180')}
        />
      )}
    </NavLink>
  );

  if (!hasDropdown) return link;

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>{link}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        // Hover-driven menu: don't let Radix move focus into the panel on open
        // or back onto the trigger on close (the returned focus flashes the nav
        // link's focus outline, which looks like a stray border on mouse-leave).
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onMouseEnter={openNow}
        onMouseLeave={closeSoon}
        // Dark panel in both themes: foreground (midnight-fjord) in light, a
        // raised popover navy in dark. Content is white since it always sits on
        // a dark surface.
        className="bg-foreground dark:bg-popover w-52 border-white/10 p-1 text-white">
        {section.subNav?.groups.map((group, gi) => (
          <div key={group.label ?? gi} className="flex flex-col">
            {group.label && (
              <Text size="xs" className="px-2 py-1 tracking-wide text-white/45 uppercase">
                {group.label}
              </Text>
            )}
            {group.items.map((item) => (
              <DropdownItem key={item.href} item={item} onNavigate={() => setOpen(false)} />
            ))}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
