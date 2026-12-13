export async function requestSignOut(send: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await send('/auth/sign-out', {
      credentials: 'same-origin',
      method: 'POST',
      redirect: 'error',
    })
    return response.status === 204
  } catch {
    return false
  }
}
