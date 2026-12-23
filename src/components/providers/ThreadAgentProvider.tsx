'use client'

import { createContext, useContext } from 'react'

const ThreadAgentContext = createContext<string | null>(null)

/** The agent the thread on screen is with, so what it drafts runs as that agent. */
export const ThreadAgentProvider = ThreadAgentContext.Provider

export const useThreadAgentId = () => useContext(ThreadAgentContext)
