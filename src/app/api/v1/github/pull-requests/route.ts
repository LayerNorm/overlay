export async function POST(request: Request) {
  const domainService = await import('@/server/app-api/v1/github/pull-requests/route')
  return domainService.POST(request)
}
