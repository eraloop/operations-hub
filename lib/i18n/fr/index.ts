import type { Dict } from '@/lib/i18n'

import { appointments } from './appointments'
import { catalog } from './catalog'
import { contacts } from './contacts'
import { events } from './events'
import { giveaways } from './giveaways'
import { inbox } from './inbox'
import { rewards } from './rewards'
import { shell } from './shell'
import { team } from './team'
import { today } from './today'
import { visits } from './visits'

/** The French of every text that has some (the key is the English text). Each screen has its own file. */
export const fr: Dict = { ...shell, ...today, ...team, ...visits, ...appointments, ...inbox, ...contacts, ...catalog, ...rewards, ...events, ...giveaways }
