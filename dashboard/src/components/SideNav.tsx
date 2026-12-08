import { navGroups } from '../routes'

interface NavProps {
  path: string
  pendingCount: number
  email?: string | null
  onSignOut?: () => void
}

export function SideNav({ path, pendingCount, email, onSignOut }: NavProps) {
  return (
    <aside className="ui-sidebar" aria-label="Workspace">
      <div className="ui-sidebar__inner">
        <nav aria-label="Primary" className="ui-sidebar__nav">
          {navGroups.map((group) => (
            <div key={group.label} className="ui-nav-group">
              <p className="ui-nav-label">{group.label}</p>
              <ul className="ui-nav-list">
                {group.items.map((item) => {
                  const active = path === item.path
                  return (
                    <li key={item.path}>
                      <a
                        href={`#${item.path}`}
                        aria-current={active ? 'page' : undefined}
                        className="ui-nav-link"
                      >
                        <span className="truncate">{item.label}</span>
                        {item.path === '/approvals' && pendingCount > 0 ? (
                          <span className="ui-nav-count">
                            {pendingCount}
                            <span className="sr-only"> pending approvals</span>
                          </span>
                        ) : null}
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="ui-sidebar__account-compat">
          <p className="ui-sidebar__account-compat-email">{email ?? ''}</p>
          <button type="button" onClick={onSignOut} className="ui-sidebar__account-compat-signout">Sign out</button>
        </div>
      </div>
    </aside>
  )
}

export function NavStrip({ path, pendingCount }: NavProps) {
  const items = navGroups.flatMap((g) => g.items)
  return (
    <div className="ui-navstrip">
      <nav aria-label="Primary mobile" className="ui-navstrip__inner">
        {items.map((item) => {
          const active = path === item.path
          return (
            <a
              key={item.path}
              href={`#${item.path}`}
              aria-current={active ? 'page' : undefined}
              className="ui-navstrip__link"
            >
              <span>{item.label}</span>
              {item.path === '/approvals' && pendingCount > 0 ? (
                <span className="ui-nav-count">{pendingCount}<span className="sr-only"> pending approvals</span></span>
              ) : null}
            </a>
          )
        })}
      </nav>
    </div>
  )
}
