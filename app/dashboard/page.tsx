'use client'

import { useSession, signOut } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useRef, useCallback } from 'react'

const PAGE_SIZE = 50

interface Request {
  id: number
  method: string
  headers: string
  body: string | null
  response: string
  statusCode: number
  createdAt: string
  endpoint: {
    url: string
  }
}

// dd-MM-yyyy HH:mm:ss in the viewer's local time. Built from the date parts
// rather than toLocaleString so the order does not shift with the browser locale.
const formatDateTime = (value: string) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}` +
    ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  )
}

const parseJsonObject = (raw: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

interface RequestsPage {
  requests: Request[]
  hasMore: boolean
  nextCursor: number | null
}

export default function Dashboard() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [requests, setRequests] = useState<Request[]>([])
  const [selectedRequest, setSelectedRequest] = useState<Request | null>(null)
  const [headersExpanded, setHeadersExpanded] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const eventSourceRef = useRef<EventSource | null>(null)
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const nextCursorRef = useRef<number | null>(null)
  const requestsRef = useRef<Request[]>([])
  const loadingMoreRef = useRef(false)
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.push('/login')
    }
  }, [status, router])

  // Mirror of `requests` for callbacks that must not re-subscribe on every change.
  useEffect(() => {
    requestsRef.current = requests
  }, [requests])

  const fetchPage = async (cursor: number | null): Promise<RequestsPage | null> => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) })
    if (cursor !== null) {
      params.set('cursor', String(cursor))
    }
    try {
      const res = await fetch(`/api/requests?${params.toString()}`)
      if (!res.ok) return null
      return (await res.json()) as RequestsPage
    } catch (error) {
      console.error('Failed to fetch requests:', error)
      return null
    }
  }

  // Loads the newest page and merges it in front of what is already loaded,
  // so pages fetched by scrolling are not thrown away on every refresh.
  const refreshLatest = useCallback(async () => {
    const page = await fetchPage(null)
    if (!page) return
    if (page.requests.length === 0) return

    const loaded = requestsRef.current
    const previousTopId = loaded.length > 0 ? loaded[0].id : null

    if (loaded.length === 0) {
      nextCursorRef.current = page.nextCursor
      setHasMore(page.hasMore)
    }

    setRequests(current => {
      const fresh = page.requests.filter(r => !current.some(c => c.id === r.id))
      return fresh.length > 0 ? [...fresh, ...current] : current
    })

    // Follow new arrivals only when the newest request was already selected.
    setSelectedRequest(current =>
      !current || current.id === previousTopId ? page.requests[0] : current
    )
  }, [])

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || nextCursorRef.current === null) return
    loadingMoreRef.current = true
    setLoadingMore(true)

    const page = await fetchPage(nextCursorRef.current)
    if (page) {
      setRequests(current => {
        const older = page.requests.filter(r => !current.some(c => c.id === r.id))
        return [...current, ...older]
      })
      nextCursorRef.current = page.nextCursor
      setHasMore(page.hasMore)
    }

    loadingMoreRef.current = false
    setLoadingMore(false)
  }, [])

  useEffect(() => {
    const loadInitial = async () => {
      const page = await fetchPage(null)
      if (!page) return
      setRequests(page.requests)
      nextCursorRef.current = page.nextCursor
      setHasMore(page.hasMore)
      setSelectedRequest(current => current ?? page.requests[0] ?? null)
    }

    loadInitial()

    const eventSource = new EventSource('/api/events')
    eventSourceRef.current = eventSource

    const stopPolling = () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current)
        pollIntervalRef.current = null
      }
    }

    // EventSource reconnects on its own, so drop the fallback once it is back.
    eventSource.onopen = stopPolling

    eventSource.onmessage = (event) => {
      stopPolling()
      const data = JSON.parse(event.data)
      if (data.type === 'new_request') {
        refreshLatest()
      }
    }

    eventSource.onerror = () => {
      console.error('EventSource error')
      // Fall back to polling; a single interval, cleared on reconnect or unmount.
      if (!pollIntervalRef.current) {
        pollIntervalRef.current = setInterval(refreshLatest, 2000)
      }
    }

    return () => {
      eventSource.close()
      eventSourceRef.current = null
      stopPolling()
    }
  }, [refreshLatest])

  const handleListScroll = () => {
    const el = listRef.current
    if (!el) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
      loadMore()
    }
  }

  // The first page can be shorter than the viewport, leaving no way to scroll.
  useEffect(() => {
    const el = listRef.current
    if (!el || !hasMore || loadingMore) return
    if (el.scrollHeight <= el.clientHeight) {
      loadMore()
    }
  }, [requests, hasMore, loadingMore, loadMore])

  const deleteRequest = async (id: number) => {
    const res = await fetch(`/api/requests/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setRequests(requests.filter(r => r.id !== id))
      if (selectedRequest?.id === id) {
        setSelectedRequest(null)
      }
    }
  }

  const deleteAllRequests = async () => {
    if (!confirm('Are you sure you want to delete all requests? This action cannot be undone.')) {
      return
    }

    try {
      const res = await fetch('/api/requests', { method: 'DELETE' })
      if (res.ok) {
        setRequests([])
        setSelectedRequest(null)
        nextCursorRef.current = null
        setHasMore(false)
      }
    } catch (error) {
      console.error('Failed to delete all requests:', error)
    }
  }

  if (status === 'loading') {
    return <div>Loading...</div>
  }

  if (!session) {
    return null
  }

  // Parsed once for the header count and the expanded view; malformed JSON must
  // not crash the detail pane the way a bare JSON.parse inside JSX would.
  const parsedHeaders = selectedRequest ? parseJsonObject(selectedRequest.headers) : null
  const headerCount = parsedHeaders ? Object.keys(parsedHeaders).length : 0

  return (
    <div className="flex h-screen">
      {/* Left Panel */}
      <div ref={listRef} onScroll={handleListScroll} className="w-1/4 bg-gray-100 p-4 overflow-y-auto">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-bold">Request Threads</h2>
          <button
            onClick={deleteAllRequests}
            className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
            title="Delete all requests"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6M14 11v6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <ul>
          {requests.map(request => (
            <li
              key={request.id}
              className={`p-2 cursor-pointer mb-2 border rounded relative ${selectedRequest?.id === request.id ? 'bg-blue-200' : 'bg-white'}`}
              onClick={() => setSelectedRequest(request)}
            >
              <div className="flex justify-between items-start">
                <div className="flex-1">
                  <div className="font-semibold">{request.method}</div>
                  <div className="text-sm text-gray-600">{formatDateTime(request.createdAt)}</div>
                  <div className="text-xs text-gray-500 truncate">{request.endpoint.url}</div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    deleteRequest(request.id)
                  }}
                  className="text-red-500 hover:text-red-700 ml-2 p-1 cursor-pointer"
                  title="Delete request"
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6M14 11v6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </li>
          ))}
        </ul>
        {loadingMore && (
          <div className="flex justify-center py-3">
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-500"></div>
          </div>
        )}
        {!hasMore && requests.length > 0 && (
          <div className="text-center text-xs text-gray-500 py-3">No more requests</div>
        )}
      </div>

      {/* Main Area */}
      <div className="w-3/4 p-4">
        <div className="flex justify-between items-center mb-4">
          <h1 className="text-2xl font-bold">Webhook Dashboard</h1>
          <button
            onClick={() => signOut()}
            className="bg-gray-500 text-white px-4 py-2 rounded hover:bg-gray-600"
          >
            Logout
          </button>
        </div>
        {requests.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mb-4"></div>
            <p className="text-lg text-gray-600">Waiting for incoming request...</p>
          </div>
        ) : selectedRequest ? (
          <div>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl">{selectedRequest.method} - {formatDateTime(selectedRequest.createdAt)}</h2>
              <button
                onClick={() => deleteRequest(selectedRequest.id)}
                className="bg-red-500 text-white px-4 py-2 rounded hover:bg-red-600"
              >
                Delete Request
              </button>
            </div>
            <div className="mb-4">
              <strong>Endpoint:</strong> {selectedRequest.endpoint.url}
            </div>
            <div className="mb-4">
              <button
                type="button"
                onClick={() => setHeadersExpanded(!headersExpanded)}
                aria-expanded={headersExpanded}
                title={headersExpanded ? 'Collapse headers' : 'Expand headers'}
                className="flex items-center gap-2 w-full text-left px-2 py-1 -mx-2 rounded hover:bg-gray-100 cursor-pointer"
              >
                <svg
                  className={`w-4 h-4 shrink-0 text-gray-600 transform transition-transform ${headersExpanded ? 'rotate-90' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
                <strong>Headers</strong>
                <span className="text-xs text-gray-500">
                  {headerCount} {headerCount === 1 ? 'entry' : 'entries'} - click to {headersExpanded ? 'collapse' : 'expand'}
                </span>
              </button>
              {headersExpanded && (
                <pre className="bg-gray-100 p-4 rounded mt-2 overflow-x-auto">
                  {parsedHeaders
                    ? JSON.stringify(parsedHeaders, null, 2)
                    : selectedRequest.headers}
                </pre>
              )}
            </div>
            {selectedRequest.body && (
              <div className="mb-4">
                <strong>Body:</strong>
                <pre className="bg-gray-100 p-4 rounded mt-2 overflow-x-auto">{selectedRequest.body}</pre>
              </div>
            )}
            <div className="mb-4">
              <strong>Response:</strong>
              <pre className="bg-gray-100 p-4 rounded mt-2 overflow-x-auto">
                {JSON.stringify({
                  data: (() => {
                    if (!selectedRequest.body) return null;
                    try {
                      return JSON.parse(selectedRequest.body);
                    } catch {
                      return selectedRequest.body; // Return as string if not JSON
                    }
                  })(),
                  id: selectedRequest.id,
                  timestamp: selectedRequest.createdAt,
                  status: 'processed',
                  statusCode: selectedRequest.statusCode
                }, null, 2)}
              </pre>
            </div>
          </div>
        ) : (
          <p>Select a request thread to view details</p>
        )}
      </div>
    </div>
  )
}
