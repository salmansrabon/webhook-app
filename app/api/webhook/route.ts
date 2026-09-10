import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { broadcast } from '../events/route'

export async function GET(request: NextRequest) {
  return handleWebhook(request, 'GET')
}

export async function POST(request: NextRequest) {
  return handleWebhook(request, 'POST')
}

// `request.url` carries the origin the server was reached on (localhost:PORT
// behind a reverse proxy), which is not the URL callers actually post to.
// Prefer the configured public base, then proxy headers, then the raw URL.
function publicWebhookUrl(request: NextRequest) {
  const url = new URL(request.url)
  const pathAndQuery = `${url.pathname}${url.search}`
  const base = process.env.WEBHOOK_PUBLIC_URL || process.env.NEXTAUTH_URL

  if (base) {
    try {
      // Resolving against the base replaces protocol, host and port together;
      // assigning `url.host` would keep the internal port when the base has none.
      return new URL(pathAndQuery, base).toString()
    } catch {
      // Malformed base: fall through to the header-derived origin.
    }
  }

  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim()
    || request.headers.get('host')

  if (forwardedHost) {
    const proto = forwardedProto || url.protocol.replace(':', '')
    try {
      return new URL(pathAndQuery, `${proto}://${forwardedHost}`).toString()
    } catch {
      // Unusable header values: fall back to the raw request URL.
    }
  }

  return url.toString()
}

async function handleWebhook(request: NextRequest, method: string) {
  const url = publicWebhookUrl(request)
  const headers = Object.fromEntries(request.headers.entries())
  const body = method === 'POST' ? await request.text() : null

  // Find or create endpoint
  let endpoint = await prisma.endpoint.findUnique({
    where: { url }
  })

  if (!endpoint) {
    endpoint = await prisma.endpoint.create({
      data: { url }
    })
  }

  // Parse the request body for response
  let requestData = null
  if (body) {
    try {
      requestData = JSON.parse(body)
    } catch {
      // If not JSON, keep as string
      requestData = body
    }
  }

  // Create request record
  const requestRecord = await prisma.request.create({
    data: {
      endpointId: endpoint.id,
      method,
      headers: JSON.stringify(headers),
      body,
      response: JSON.stringify({
        data: requestData,
        timestamp: new Date().toISOString(),
        processed: true
      }),
      statusCode: 200,
    }
  })

  // Broadcast new request to all connected clients
  broadcast(JSON.stringify({
    type: 'new_request',
    requestId: requestRecord.id,
    endpoint: endpoint.url,
    method: method,
    timestamp: requestRecord.createdAt
  }))

  return NextResponse.json({
    data: requestData,
    id: requestRecord.id,
    timestamp: requestRecord.createdAt,
    status: 'processed',
    statusCode: 200
  })
}