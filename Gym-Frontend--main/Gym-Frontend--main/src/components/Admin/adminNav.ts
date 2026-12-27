import {
  LayoutDashboard, CalendarCheck, Users, RefreshCw, BarChart2, PieChart, TrendingUp, CreditCard,
  FileCheck, ShoppingBag, Image, Settings, Dumbbell, ClipboardList, Inbox, UserCog, MessageCircle, ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

/** The programme's field colours (src/styles/pictogram.css), one per section. Red is kept for errors. */
export type SectionHue = 'sky' | 'meadow' | 'forest' | 'blue' | 'orange' | 'silver' | 'lemon';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Divider colour: the tab on the rail and the page wash when the section is open */
  hue: SectionHue;
  badge?: string;
  /** Everyday words staff might type for this page in the command palette */
  keywords?: string;
}

/** The admin pages, grouped as the sidebar shows them. The command palette searches the same list. */
export const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Operations',
    items: [
      { id: 'dashboard', hue: 'sky', label: 'Dashboard', icon: LayoutDashboard, keywords: 'home today overview' },
      { id: 'attendance', hue: 'meadow', label: 'Attendance Desk', icon: CalendarCheck, badge: 'Live', keywords: 'check in checkin desk entry visits' },
      { id: 'members', hue: 'forest', label: 'Members', icon: Users, keywords: 'people list directory clients' },
      { id: 'inbox', hue: 'blue', label: 'Inquiries & Leads', icon: Inbox, keywords: 'enquiry inquiry leads messages contact inbox' },
      { id: 'follow-ups', hue: 'meadow', label: 'WhatsApp Follow-Ups', icon: MessageCircle, keywords: 'remind reminders whatsapp follow up absent dues' },
      { id: 'renewals', hue: 'orange', label: 'Renewals', icon: RefreshCw, keywords: 'renew expiring approve pending payment' },
      { id: 'plans', hue: 'forest', label: 'Diet & Workout', icon: ClipboardList, keywords: 'diet workout plan nutrition exercise' },
      { id: 'pt', hue: 'forest', label: 'Personal Training', icon: Dumbbell, keywords: 'pt trainer sessions coaching' },
    ],
  },
  {
    title: 'Money',
    items: [
      { id: 'revenue', hue: 'silver', label: 'Revenue Analytics', icon: BarChart2, keywords: 'money income earnings collection sales' },
      { id: 'reports', hue: 'silver', label: 'Reports', icon: PieChart, keywords: 'report export summary analytics' },
      { id: 'expenses', hue: 'silver', label: 'Expenses', icon: CreditCard, keywords: 'spend spending costs bills rent salary' },
      { id: 'verify-receipt', hue: 'silver', label: 'Verify Receipt', icon: FileCheck, keywords: 'receipt check proof payment rcp' },
    ],
  },
  {
    title: 'Gym',
    items: [
      { id: 'store', hue: 'lemon', label: 'Gym Store', icon: ShoppingBag, keywords: 'shop products stock inventory protein supplements' },
      { id: 'store-revenue', hue: 'lemon', label: 'Store Sales', icon: TrendingUp, keywords: 'shop sales orders' },
      { id: 'website-assets', hue: 'lemon', label: 'Media & Gallery', icon: Image, keywords: 'photos images gallery website' },
      { id: 'staff', hue: 'lemon', label: 'Staff & Roles', icon: UserCog, keywords: 'staff team employees receptionist trainer accounts' },
      { id: 'permissions', hue: 'lemon', label: 'Permissions', icon: ShieldCheck, keywords: 'access roles rights' },
      { id: 'settings', hue: 'lemon', label: 'Settings', icon: Settings, keywords: 'settings gym info pricing prices plans offers whatsapp' },
    ],
  },
];

const HUES: Record<string, SectionHue> = Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((i) => [i.id, i.hue])));
/** The divider colour of a section; pages outside the rail (a member's page) read as Members. */
export const sectionHue = (id: string | null | undefined): SectionHue => (id && HUES[id]) || (id === 'member' ? 'forest' : 'sky');
/** The rail group a section sits in, for the board's label. */
export const sectionGroup = (id: string | null | undefined): string | undefined => NAV_GROUPS.find((g) => g.items.some((i) => i.id === id))?.title;
