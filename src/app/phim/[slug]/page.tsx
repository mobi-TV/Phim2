import { redirect } from 'next/navigation';

interface MovieDetailPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export default async function MovieDetailPage({ params }: MovieDetailPageProps) {
  const { slug } = await params;
  redirect(`/xem-phim/${slug}`);
}
