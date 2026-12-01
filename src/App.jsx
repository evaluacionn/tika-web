import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext.jsx'
import { ServicesProvider } from './context/ServicesContext.jsx'
import { BookingProvider } from './context/BookingContext.jsx'
import RequireAuth from './components/auth/RequireAuth.jsx'
import LoadingState from './components/ui/LoadingState.jsx'

import PublicLayout from './components/layout/PublicLayout.jsx'
import Home from './pages/public/Home.jsx'
import Services from './pages/public/Services.jsx'
import HowItWorks from './pages/public/HowItWorks.jsx'
import About from './pages/public/About.jsx'
import FAQ from './pages/public/FAQ.jsx'

import Login from './pages/auth/Login.jsx'
import SignUp from './pages/auth/SignUp.jsx'
import ForgotPassword from './pages/auth/ForgotPassword.jsx'
import ResetPassword from './pages/auth/ResetPassword.jsx'

import SelectService from './pages/booking/SelectService.jsx'
import PetCustomerInfo from './pages/booking/PetCustomerInfo.jsx'
import DateLocation from './pages/booking/DateLocation.jsx'
import ReviewConfirm from './pages/booking/ReviewConfirm.jsx'
import Confirmation from './pages/booking/Confirmation.jsx'

// Private areas are split into separate chunks so public visitors do not
// download the account / staff / admin code.
const MyBookings = lazy(() => import('./pages/account/MyBookings.jsx'))
const BookingDetail = lazy(() => import('./pages/account/BookingDetail.jsx'))
const MyPets = lazy(() => import('./pages/account/MyPets.jsx'))
const Profile = lazy(() => import('./pages/account/Profile.jsx'))
const StaffDashboard = lazy(() => import('./pages/staff/StaffDashboard.jsx'))
const AdminServices = lazy(() => import('./pages/admin/AdminServices.jsx'))
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers.jsx'))

const STAFF_ROLES = ['staff', 'admin']
const ADMIN_ROLES = ['admin']

export default function App() {
  return (
    <AuthProvider>
      <ServicesProvider>
        <BookingProvider>
          <Suspense fallback={<LoadingState fullPage />}>
            <Routes>
              <Route path="/" element={<PublicLayout><Home /></PublicLayout>} />
              <Route path="/services" element={<PublicLayout><Services /></PublicLayout>} />
              <Route path="/how-it-works" element={<PublicLayout><HowItWorks /></PublicLayout>} />
              <Route path="/about" element={<PublicLayout><About /></PublicLayout>} />
              <Route path="/faq" element={<PublicLayout><FAQ /></PublicLayout>} />

              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<SignUp />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />

              {/* Visitors can go through the booking steps; confirming requires an account. */}
              <Route path="/booking/service" element={<SelectService />} />
              <Route path="/booking/pet-info" element={<PetCustomerInfo />} />
              <Route path="/booking/schedule" element={<DateLocation />} />
              <Route path="/booking/review" element={<ReviewConfirm />} />
              <Route path="/booking/confirmation/:bookingId" element={<RequireAuth><Confirmation /></RequireAuth>} />
              <Route path="/booking/confirmation" element={<Navigate to="/account/bookings" replace />} />

              <Route path="/account" element={<Navigate to="/account/bookings" replace />} />
              <Route path="/account/bookings" element={<RequireAuth><MyBookings /></RequireAuth>} />
              <Route path="/account/bookings/:bookingId" element={<RequireAuth><BookingDetail /></RequireAuth>} />
              <Route path="/account/pets" element={<RequireAuth><MyPets /></RequireAuth>} />
              <Route path="/account/profile" element={<RequireAuth><Profile /></RequireAuth>} />

              <Route path="/staff" element={<RequireAuth roles={STAFF_ROLES}><StaffDashboard /></RequireAuth>} />
              <Route path="/admin" element={<Navigate to="/admin/services" replace />} />
              <Route path="/admin/services" element={<RequireAuth roles={ADMIN_ROLES}><AdminServices /></RequireAuth>} />
              <Route path="/admin/users" element={<RequireAuth roles={ADMIN_ROLES}><AdminUsers /></RequireAuth>} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BookingProvider>
      </ServicesProvider>
    </AuthProvider>
  )
}
