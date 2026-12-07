import { Instagram, Phone, Send } from 'lucide-react'
import { site } from '../data/site'
import { useLanguage } from '../context/LanguageContext'

// Thumb-reach contact bar for phones; hidden from the lg breakpoint up.
export default function StickyActionBar() {
  const { t } = useLanguage()
  const item = 'flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium active:bg-white/5'
  return (
    <nav aria-label={t.contact.kicker} className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-charcoal pb-[env(safe-area-inset-bottom)] lg:hidden">
      <div className="grid grid-cols-3 divide-x divide-white/10">
        <a href={site.phoneHref} className={`${item} text-bronze-300`}>
          <Phone size={18} />
          {t.nav.call}
        </a>
        <a href={site.telegramHref} target="_blank" rel="noopener noreferrer" className={`${item} text-ivory/85`}>
          <Send size={18} />
          {t.contact.telegram}
        </a>
        <a href={site.instagramHref} target="_blank" rel="noopener noreferrer" className={`${item} text-ivory/85`}>
          <Instagram size={18} />
          {t.contact.instagram}
        </a>
      </div>
    </nav>
  )
}
