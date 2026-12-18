import { createSlice, createAsyncThunk } from '@reduxjs/toolkit'
import { authApi } from '../../services/authApi'
import { clearCache } from '../../utils/apiCache'

// ── Async Thunks ──────────────────────────────────────────
function buildStoredUser(rawUser = {}, extraFlags = {}) {
  return {
    shopName: rawUser.shopName || '',
    email: rawUser.email || '',
    firstName: rawUser.firstName || rawUser.first_name || '',
    lastName: rawUser.lastName || rawUser.last_name || '',
    phone: rawUser.phone || '',
    gstin: rawUser.gstin || '',
    address: rawUser.address || '',
    billingCountry: rawUser.billingCountry || 'India',
    usageType: rawUser.usageType || 'Sales',
    workspaceHandle: rawUser.workspaceHandle || '',
    logoUrl: rawUser.logoUrl || '',
    avatarUrl: rawUser.avatarUrl || '',
    needsProfileCompletion: Boolean(extraFlags.needsProfileCompletion ?? rawUser.needsProfileCompletion),
  }
}

function persistSessionData(data, userObj) {
  sessionStorage.setItem('ws_token', data.token)
  sessionStorage.setItem('ws_user', JSON.stringify(userObj))
  if (userObj.logoUrl) {
    sessionStorage.setItem('ws_active_workspace_logo', userObj.logoUrl)
  } else {
    sessionStorage.removeItem('ws_active_workspace_logo')
  }
  if (data.activeWorkspaceId || data.user?.id) {
    sessionStorage.setItem('ws_active_workspace_id', data.activeWorkspaceId || data.user.id)
  }
  if (data.activeWorkspaceName || data.user?.shopName) {
    sessionStorage.setItem('ws_active_workspace_name', data.activeWorkspaceName || data.user.shopName)
  }
  if (data.activeRole) {
    sessionStorage.setItem('ws_active_role', data.activeRole)
  }
  if (data.activePermissions) {
    sessionStorage.setItem('ws_active_permissions', JSON.stringify(data.activePermissions))
  } else if (data.activePermissions === null) {
    sessionStorage.removeItem('ws_active_permissions')
  }
}

export const loginThunk = createAsyncThunk(
  'auth/login',
  async ({ email, password }, { rejectWithValue }) => {
    try {
      clearCache()
      const data = await authApi.login({ email, password })
      const userObj = buildStoredUser(data.user)
      persistSessionData(data, userObj)
      return { ...data, userObj, successMessage: 'Welcome back! Login successful.' }
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Invalid email or password.')
    }
  }
)

export const loginWithOtpThunk = createAsyncThunk(
  'auth/loginWithOtp',
  async ({ email, otp }, { rejectWithValue }) => {
    try {
      clearCache()
      const data = await authApi.loginWithOtp({ email, otp })
      const userObj = buildStoredUser(data.user, { needsProfileCompletion: data.needsProfileCompletion })
      persistSessionData(data, userObj)
      return {
        ...data,
        userObj,
        successMessage: data.needsProfileCompletion
          ? 'Signed in! Please complete your business details.'
          : 'Welcome back! Login successful.',
      }
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Invalid or expired OTP code.')
    }
  }
)

export const googleLoginThunk = createAsyncThunk(
  'auth/googleLogin',
  async ({ credential, accessToken, inviteToken }, { rejectWithValue }) => {
    try {
      clearCache()
      const data = await authApi.googleLogin({ credential, accessToken, inviteToken })
      const userObj = buildStoredUser(data.user, { needsProfileCompletion: data.needsProfileCompletion })
      persistSessionData(data, userObj)
      return {
        ...data,
        userObj,
        successMessage: data.needsProfileCompletion
          ? 'Signed in with Google! Please complete your business details.'
          : 'Welcome back! Signed in with Google.',
      }
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Google sign-in failed.')
    }
  }
)

export const completeProfileThunk = createAsyncThunk(
  'auth/completeProfile',
  async (payload, { rejectWithValue }) => {
    try {
      const data = await authApi.completeProfile(payload)
      clearCache()
      const userObj = buildStoredUser(data.user, { needsProfileCompletion: false })
      if (data.token) {
        sessionStorage.setItem('ws_token', data.token)
      }
      sessionStorage.setItem('ws_user', JSON.stringify(userObj))
      sessionStorage.setItem('ws_show_welcome_banner', '1')
      if (data.activeWorkspaceName) {
        sessionStorage.setItem('ws_active_workspace_name', data.activeWorkspaceName)
      }
      if (userObj.logoUrl) {
        sessionStorage.setItem('ws_active_workspace_logo', userObj.logoUrl)
      }
      return { ...data, userObj }
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Failed to save profile details.')
    }
  }
)

export const registerThunk = createAsyncThunk(
  'auth/register',
  async (formData, { rejectWithValue }) => {
    try {
      // Registration can happen in a browser that previously held another
      // user's workspace data. Reset cached responses before switching users.
      clearCache()
      const data = await authApi.register(formData)
      const userObj = {
        shopName: data.user.shopName,
        email: data.user.email,
        firstName: data.user.firstName || data.user.first_name || '',
        lastName: data.user.lastName || data.user.last_name || '',
        phone: data.user.phone || '',
        gstin: data.user.gstin || '',
        address: data.user.address || '',
      }
      sessionStorage.setItem('ws_token', data.token)
      sessionStorage.setItem('ws_user', JSON.stringify(userObj))
      sessionStorage.setItem('ws_show_welcome_banner', '1')

      // Prefer the backend-resolved active workspace (especially for invited
      // members), then fall back to the pending/default workspace.
      const activeWorkspaceId = data.activeWorkspaceId || data.defaultWorkspaceId || data.user.id
      const activeWorkspaceName = data.activeWorkspaceName || data.defaultWorkspaceName || data.user.shopName
      sessionStorage.setItem('ws_active_workspace_id', activeWorkspaceId)
      sessionStorage.setItem('ws_active_workspace_name', activeWorkspaceName)
      sessionStorage.removeItem('ws_perms_synced')

      // Set role & permissions so PrivateRoute and Sidebar read correct values immediately
      sessionStorage.setItem('ws_active_role', data.activeRole || 'Member')
      if (data.activePermissions) {
        sessionStorage.setItem('ws_active_permissions', JSON.stringify(data.activePermissions))
      } else {
        sessionStorage.removeItem('ws_active_permissions')
      }

      return { ...data, successMessage: 'Workspace created successfully! Welcome.' }
    } catch (err) {
      return rejectWithValue(err.response?.data?.message || 'Registration failed. Please try again.')
    }
  }
)

// ── Initial State ─────────────────────────────────────────
const getStoredUser = () => {
  try {
    return typeof sessionStorage !== 'undefined' ? JSON.parse(sessionStorage.getItem('ws_user') || 'null') : null
  } catch {
    return null
  }
}

const initialState = {
  user: getStoredUser(),
  token: typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('ws_token') || null) : null,
  status: 'idle',   // 'idle' | 'loading' | 'succeeded' | 'failed'
  error: null,
  emailStep: 'email', // 'email' | 'checking' | 'password'
}

// ── Slice ─────────────────────────────────────────────────
const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    logout(state) {
      state.user = null
      state.token = null
      state.status = 'idle'
      state.error = null
      state.emailStep = 'email'
      // Clear ALL user-specific keys so switching accounts is fully clean
      sessionStorage.removeItem('ws_token')
      sessionStorage.removeItem('ws_user')
      sessionStorage.removeItem('ws_active_workspace_id')
      sessionStorage.removeItem('ws_active_workspace_name')
      sessionStorage.removeItem('ws_active_role')
      sessionStorage.removeItem('ws_active_permissions')
      sessionStorage.removeItem('ws_perms_synced')
      sessionStorage.removeItem('ws_favorites')
      sessionStorage.removeItem('ws_active_workspace_logo')
      sessionStorage.removeItem('ws_show_welcome_banner')
      // Wipe in-memory API cache so no data leaks to the next user/workspace
      clearCache()
      try {
        window.google?.accounts?.id?.disableAutoSelect?.()
      } catch {
        // Ignore if GIS script is not loaded
      }
    },
    clearError(state) {
      state.error = null
    },
    setEmailStep(state, action) {
      state.emailStep = action.payload
    },
    updateUser(state, action) {
      state.user = { ...state.user, ...action.payload }
      sessionStorage.setItem('ws_user', JSON.stringify(state.user))
    },
  },
  extraReducers: (builder) => {
    // Login
    builder
      .addCase(loginThunk.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(loginThunk.fulfilled, (state, action) => {
        state.status = 'succeeded'
        state.user = {
          shopName: action.payload.user.shopName,
          email: action.payload.user.email,
          firstName: action.payload.user.firstName || action.payload.user.first_name || '',
          lastName: action.payload.user.lastName || action.payload.user.last_name || '',
          phone: action.payload.user.phone || '',
          gstin: action.payload.user.gstin || '',
          address: action.payload.user.address || '',
        }
        state.token = action.payload.token
      })
      .addCase(loginThunk.rejected, (state, action) => {
        state.status = 'failed'
        state.error = action.payload
      })

    // Register
    builder
      .addCase(registerThunk.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(registerThunk.fulfilled, (state, action) => {
        state.status = 'succeeded'
        state.user = {
          shopName: action.payload.user.shopName,
          email: action.payload.user.email,
          firstName: action.payload.user.firstName || action.payload.user.first_name || '',
          lastName: action.payload.user.lastName || action.payload.user.last_name || '',
          phone: action.payload.user.phone || '',
          gstin: action.payload.user.gstin || '',
          address: action.payload.user.address || '',
        }
        state.token = action.payload.token
      })
      .addCase(registerThunk.rejected, (state, action) => {
        state.status = 'failed'
        state.error = action.payload
      })

    // Google Login
    builder
      .addCase(googleLoginThunk.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(googleLoginThunk.fulfilled, (state, action) => {
        state.status = 'succeeded'
        state.user = action.payload.userObj
        state.token = action.payload.token
      })
      .addCase(googleLoginThunk.rejected, (state, action) => {
        state.status = 'failed'
        state.error = action.payload
      })

    // Email OTP Login
    builder
      .addCase(loginWithOtpThunk.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(loginWithOtpThunk.fulfilled, (state, action) => {
        state.status = 'succeeded'
        state.user = action.payload.userObj
        state.token = action.payload.token
      })
      .addCase(loginWithOtpThunk.rejected, (state, action) => {
        state.status = 'failed'
        state.error = action.payload
      })

    // Complete Profile after Google Login
    builder
      .addCase(completeProfileThunk.fulfilled, (state, action) => {
        state.user = action.payload.userObj
        if (action.payload.token) {
          state.token = action.payload.token
        }
      })
  },
})

export const { logout, clearError, setEmailStep, updateUser } = authSlice.actions
export default authSlice.reducer

// Selectors
export const selectAuth = (state) => state.auth
export const selectUser = (state) => state.auth.user
export const selectToken = (state) => state.auth.token
export const selectIsAuth = (state) => !!state.auth.token
export const selectAuthStatus = (state) => state.auth.status
export const selectAuthError = (state) => state.auth.error
