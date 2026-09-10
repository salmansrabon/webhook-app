import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const endpointId = searchParams.get('endpointId')
  const cursor = searchParams.get('cursor')

  const parsedLimit = parseInt(searchParams.get('limit') ?? '', 10)
  const limit = Number.isNaN(parsedLimit)
    ? DEFAULT_LIMIT
    : Math.min(Math.max(parsedLimit, 1), MAX_LIMIT)

  const cursorId = cursor ? parseInt(cursor, 10) : null
  if (cursor && Number.isNaN(cursorId)) {
    return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 })
  }

  try {
    // Fetch one extra row to know whether another page exists.
    const rows = await prisma.request.findMany({
      where: endpointId ? { endpointId: parseInt(endpointId) } : {},
      include: {
        endpoint: true
      },
      orderBy: { id: 'desc' },
      take: limit + 1,
      ...(cursorId !== null ? { cursor: { id: cursorId }, skip: 1 } : {})
    })

    const hasMore = rows.length > limit
    const requests = hasMore ? rows.slice(0, limit) : rows

    return NextResponse.json({
      requests,
      hasMore,
      nextCursor: hasMore ? requests[requests.length - 1].id : null
    })
  } catch {
    return NextResponse.json({ error: 'Failed to fetch requests' }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    await prisma.request.deleteMany({})
    return NextResponse.json({ message: 'All requests deleted' })
  } catch {
    return NextResponse.json({ error: 'Failed to delete all requests' }, { status: 500 })
  }
}
