import { AppPage } from '@/components/app/app-page'

/** What a customer sees when they open the link or scan the code: the business, and the offer to add its app. */
export default function CustomerAppLanding({ params }: PageProps<'/c/[key]'>) {
  return <AppPage params={params} install />
}
