import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { dayText, HOME_TEXTS, plainDateText, timeText, type CustomerHome } from '@/lib/customers/home'
import type { NewsItem } from '@/lib/customers/news'
import type { CustomerLanguage } from '@/lib/customer-language.mjs'
import { goalText, rewardText } from '@/lib/rewards/sentence'

/**
 * A customer's own visits, bookings, rewards, offers and packages, in the business's language and time zone. Only
 * what the business shows them: no amounts of money, notes or photos.
 */
export function MySpace({ home, language, news = [] }: { home: CustomerHome; language: CustomerLanguage; news?: NewsItem[] }) {
  const t = HOME_TEXTS[language]
  return (
    <>
      {news.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.newsTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-4">
              {news.map((item) => (
                <li key={item.id} className="flex flex-col gap-2 text-sm">
                  {item.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a picture the business uploaded, of any size
                    <img src={item.photoUrl} alt="" className="max-h-56 w-full rounded-md border object-cover" />
                  ) : null}
                  <p className="whitespace-pre-line">{item.body}</p>
                  <span className="text-xs text-muted-foreground">{dayText(item.at, home.timeZone, language)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t.nextTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {home.upcoming.length ? (
            <ul className="flex flex-col gap-3">
              {home.upcoming.map((visit) => (
                <li key={visit.startTime} className="flex flex-col text-sm">
                  <span className="font-medium">
                    {dayText(visit.startTime, home.timeZone, language)}, {timeText(visit.startTime, home.timeZone, language)}
                  </span>
                  <span className="text-muted-foreground">
                    {visit.service ?? t.service}
                    {visit.confirmed ? '' : ` · ${t.awaiting}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t.nextNone}</p>
          )}
        </CardContent>
      </Card>

      {home.rewards.available.length || home.rewards.cards.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.rewardsTitle}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {home.rewards.available.map((reward) => (
              <div key={reward.code} className="flex flex-col gap-1 rounded-lg border border-dashed p-3">
                <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.rewardsWaiting}</span>
                <span className="font-medium">{rewardText(reward.reward, language)}</span>
                <span className="text-sm text-muted-foreground">{t.rewardShow}</span>
                <span className="font-mono text-xl font-semibold tracking-widest">{reward.code}</span>
                <span className="text-xs text-muted-foreground">{t.until(plainDateText(reward.validUntil, language))}</span>
              </div>
            ))}
            {home.rewards.cards
              .filter((card) => card.state !== 'waiting')
              .map((card, index) => (
                <div key={index} className="flex flex-col gap-2">
                  <span className="text-sm font-medium">
                    {goalText(card.goal, language)} → {rewardText(card.reward, language)}
                  </span>
                  {card.state === 'idle' ? (
                    <span className="text-xs text-muted-foreground">{t.rewardIdle}</span>
                  ) : card.state === 'pending' ? (
                    <>
                      <div className="flex gap-1.5" aria-hidden>
                        {Array.from({ length: Math.min(card.needed, 12) }, (_, i) => (
                          <span key={i} className="h-2.5 flex-1 rounded-full bg-primary" />
                        ))}
                      </div>
                      <span className="text-xs text-muted-foreground">{t.rewardPending}</span>
                    </>
                  ) : (
                    <>
                      {card.needed <= 12 ? (
                        <div className="flex gap-1.5" aria-hidden>
                          {Array.from({ length: card.needed }, (_, i) => (
                            <span key={i} className={`h-2.5 flex-1 rounded-full ${i < card.counted ? 'bg-primary' : 'bg-muted'}`} />
                          ))}
                        </div>
                      ) : null}
                      <span className="text-xs text-muted-foreground">
                        {t.rewardProgress(card.counted, card.needed)}
                        {card.windowEnd ? ` · ${t.rewardEnds(plainDateText(card.windowEnd, language))}` : ''}
                      </span>
                    </>
                  )}
                </div>
              ))}
          </CardContent>
        </Card>
      ) : null}

      {home.offers.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.offersTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {home.offers.map((offer) => (
                <li key={offer.code} className="flex flex-col text-sm">
                  <span className="font-medium">{t.offer(offer.discountPercent, offer.forWhat)}</span>
                  <span className="font-mono tracking-widest">{offer.code}</span>
                  <span className="text-xs text-muted-foreground">{t.until(plainDateText(offer.validUntil, language))}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {home.packages.length ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.packagesTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-3">
              {home.packages.map((pack) => (
                <li key={`${pack.name}${pack.expiresOn}`} className="flex flex-col text-sm">
                  <span className="font-medium">{pack.name}</span>
                  <span>{t.packageLeft(pack.usesLeft, pack.usesTotal)}</span>
                  <span className="text-xs text-muted-foreground">{t.until(plainDateText(pack.expiresOn, language))}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t.visitsTitle}</CardTitle>
          {home.visits.total ? <CardDescription>{t.visitsCount(home.visits.total)}</CardDescription> : null}
        </CardHeader>
        <CardContent>
          {home.visits.recent.length ? (
            <ul className="flex flex-col gap-2">
              {home.visits.recent.map((visit) => (
                <li key={visit.at} className="flex flex-col text-sm">
                  <span className="font-medium">{dayText(visit.at, home.timeZone, language)}</span>
                  <span className="text-muted-foreground">{visit.services.length ? visit.services.join(', ') : t.service}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t.visitsNone}</p>
          )}
        </CardContent>
      </Card>
    </>
  )
}
