import { useState, useEffect, useRef } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { Id } from '../../convex/_generated/dataModel';
import type { Place } from '../lib/placeActions';

interface ChatProps {
  userId: Id<'users'>;
  userGroup?: string | null;
  // Fly the map to a place shared in a message.
  onShowPlace: (place: Place) => void;
}

export function Chat({ userId, userGroup, onShowPlace }: ChatProps) {
  const [message, setMessage] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  // Timestamp of the newest message the user has seen. Updated when the chat
  // is collapsed; anything newer from someone else counts as unread.
  const [lastReadAt, setLastReadAt] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const users = useQuery(api.myFunctions.getUsers, {
    group: userGroup ?? undefined,
  }) ?? [];
  const [receiverId, setReceiverId] = useState<Id<'users'> | 'all'>('all');

  const messages = useQuery(api.myFunctions.getMessages, { limit: 50, userId });
  const sendMessage = useMutation(api.myFunctions.sendMessage);
  const deleteReceived = useMutation(api.myFunctions.deleteReceivedMessages);

  const latestTimestamp = messages?.[messages.length - 1]?.timestamp ?? 0;
  const unreadCount =
    messages?.filter((msg) => msg.userId !== userId && msg.timestamp > lastReadAt).length ?? 0;

  const collapse = () => {
    setLastReadAt((prev) => Math.max(prev, latestTimestamp));
    setIsExpanded(false);
  };

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (message.trim() && userId) {
      void sendMessage({
        userId,
        text: message.trim(),
        ...(receiverId !== 'all' ? { receiverId } : {}),
      });
      setMessage('');
    }
  };

  // Collapsed state: show a floating chat icon button instead of the bar.
  if (!isExpanded) {
    return (
      <button
        onClick={() => setIsExpanded(true)}
        className="fixed bottom-0 right-0 m-2 sm:m-4 w-14 h-14 rounded-full bg-blue-600 hover:bg-blue-700
                   text-white shadow-xl flex items-center justify-center transition-colors"
        style={{ zIndex: 9999 }}
        title={unreadCount > 0 ? `Open chat (${unreadCount} unread)` : 'Open chat'}
        aria-label={unreadCount > 0 ? `Open chat, ${unreadCount} unread` : 'Open chat'}
      >
        {/* Chat bubble icon */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z" />
        </svg>
        {/* Unread count badge */}
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 text-xs bg-red-500 text-white min-w-5 h-5 px-1
                           rounded-full flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      className={`fixed bottom-0 right-0 left-0 sm:left-auto m-2 sm:m-4 bg-white dark:bg-slate-800 rounded-lg shadow-xl
                  border-2 border-gray-200 dark:border-gray-700 transition-all duration-300
                  z-50 w-auto sm:w-96 max-w-[calc(100vw-1rem)] sm:max-w-96
                  h-[min(500px,calc(100vh-1rem))] sm:h-[500px]`}
      style={{ zIndex: 9999 }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between p-3 border-b-2 border-gray-200
                    dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-700"
        onClick={collapse}
      >
        <div className="flex items-center gap-2">
          <div className="w-3 h-3 bg-green-500 rounded-full"></div>
          <span className="font-semibold text-gray-900 dark:text-white">Chat</span>
          {/* Messages are always sent as the logged-in user */}
          <div className="flex items-center gap-2">
            <label className="text-xs text-gray-500 dark:text-gray-400">To:</label>
            <select
              value={receiverId}
              onChange={(e) => setReceiverId(e.target.value as Id<'users'> | 'all')}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              className="text-xs px-2 py-0.5 border rounded bg-white dark:bg-slate-700 dark:text-white"
            >
              <option value="all">Everyone</option>
              {users.filter((u) => u._id !== userId).map((u) => (
                <option key={u._id} value={u._id}>
                  {u.username}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {isExpanded && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                void deleteReceived({ userId });
              }}
              className="text-xs text-red-500 hover:text-red-700 px-1"
              title="Delete all received messages"
            >
              Clear
            </button>
          )}
          <button className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200">
            −
          </button>
        </div>
      </div>

      {/* Chat Content */}
      {isExpanded && (
        <>
          {/* Messages */}
          <div className="h-[calc(100%-7.5rem)] sm:h-[380px] overflow-y-auto p-4 space-y-3">
            {messages?.map((msg, idx) => {
              const isOwnMessage = msg.userId === userId;
              const isDM = msg.receiverId !== undefined;
              return (
                <div key={idx} className={`flex flex-col ${isOwnMessage ? 'items-end' : 'items-start'}`}>
                  <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">
                    {msg.username}
                    {isDM && <span className="ml-1 text-purple-500">(DM)</span>}
                  </div>
                  <div
                    className={`max-w-[80%] px-3 py-2 rounded-lg ${
                      isOwnMessage
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-200 dark:bg-slate-700 text-gray-900 dark:text-white'
                    }`}
                  >
                    {msg.text}
                    {msg.expiresAt !== undefined && (
                      <div
                        className={`text-xs mt-1 ${isOwnMessage ? 'text-blue-100' : 'text-gray-500 dark:text-gray-400'}`}
                      >
                        ⏰ Expires{' '}
                        {new Date(msg.expiresAt).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    )}
                    {msg.place && (
                      <button
                        type="button"
                        onClick={() => msg.place && onShowPlace(msg.place)}
                        className={`mt-1 block w-full text-left text-xs underline ${
                          isOwnMessage ? 'text-blue-100' : 'text-blue-600 dark:text-blue-300'
                        }`}
                        title={`${msg.place.latitude.toFixed(5)}, ${msg.place.longitude.toFixed(5)}`}
                      >
                        📍 Show on map
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-gray-400 mt-1">{new Date(msg.timestamp).toLocaleTimeString()}</div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {/* Input */}
          <form onSubmit={handleSubmit} className="p-3 border-t-2 border-gray-200 dark:border-gray-700">
            <div className="flex gap-2">
              <input
                type="text"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Type a message..."
                className="flex-1 px-3 py-2 border-2 border-gray-300 dark:border-gray-600 rounded-lg
                         focus:outline-none focus:border-blue-500 dark:bg-slate-700 dark:text-white text-sm"
                maxLength={500}
              />
              <button
                type="submit"
                disabled={!message.trim()}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400
                         text-white font-semibold px-4 py-2 rounded-lg transition-colors text-sm"
              >
                Send
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
