import { AppPage } from '@/components/app/app-page'

/** What opens from the icon on the home screen (the manifest's start_url). */
export default function CustomerAppHome({ params }: PageProps<'/c/[key]/home'>) {
  return <AppPage params={params} install={false} />
}
