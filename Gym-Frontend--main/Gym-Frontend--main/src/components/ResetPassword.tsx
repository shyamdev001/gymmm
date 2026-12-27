import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { Dumbbell, Eye, EyeOff, Loader2 } from 'lucide-react';
import { apiFetch } from '../utils/apiFetch';
import { useBrand } from '../hooks/useBrand';

// NavBar component
function NavBar() {
  const brand = useBrand();
  return (
    <nav className="bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80 p-4">
      <div className="container mx-auto flex justify-between items-center">
        <div className="flex items-center space-x-2">
          <Dumbbell className="text-brand-400" size={24} />
          <span className="text-slate-900 text-2xl font-[820] [font-stretch:78%] cursor-default">
            {brand.name}
          </span>
        </div>
      </div>
    </nav>
  );
}

// Footer component
function Footer() {
  const brand = useBrand();
  return (
    <footer className="bg-slate-950 border-t border-slate-800/80 text-slate-700 py-8 mt-auto">
      <div className="container mx-auto px-4">
        <div className="grid grid-cols-1 gap-8 text-sm">
          <div>
            <h3 className="text-base font-bold text-slate-900 mb-3">Contact Us</h3>
            {brand.email && <p className="text-slate-600">Email: {brand.email}</p>}
            {brand.phone && <p className="text-slate-600">Phone: {brand.phone}</p>}
          </div>
        </div>
      </div>
    </footer>
  );
}

const ResetPassword: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!password || !confirmPassword) {
      setError('Please fill in all fields');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (!token) {
      setError('Invalid reset token');
      return;
    }

    setIsLoading(true);

    try {
      const response = await apiFetch(`${API_BASE_URL}/api/auth/reset-password/${token}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ password })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || 'Failed to reset password');
      }

      setSuccess(true);
      toast.success('Password has been reset successfully!');

      // Redirect to login after 2 seconds
      setTimeout(() => {
        navigate('/admin/login');
      }, 2000);
    } catch (err) {
      console.error('Reset password error:', err);
      if (err instanceof Error) {
        setError(err.message || 'Failed to reset password. Please try again.');
        toast.error(err.message || 'Failed to reset password. Please try again.');
      } else {
        setError('An unexpected error occurred. Please try again.');
        toast.error('An unexpected error occurred.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-900 flex flex-col">
      <NavBar />
      <main className="flex-grow flex items-center justify-center px-4 py-24">
        <div className="w-full max-w-md bg-slate-900/90 backdrop-blur-xl border border-slate-800 rounded-2xl shadow-2xl p-6 sm:p-10 mx-auto">
          <h2 className="text-3xl font-black text-center mb-8 text-slate-900 tracking-tight">Reset Password</h2>
          {error && (
            <div className="mb-6 p-4 bg-rose-500/10 border border-rose-500/30 text-rose-400 rounded-xl text-sm font-medium">
              {error}
            </div>
          )}
          {success ? (
            <div className="space-y-6">
              <div className="mb-6 p-4 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-xl">
                <p className="font-semibold">Password reset successful!</p>
                <p className="mt-1 text-sm text-emerald-400/90">Redirecting to login page...</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/admin/login')}
                className="w-full px-6 py-3.5 text-base font-bold text-brand-contrast rounded-xl shadow-lg shadow-brand-500/20 transition-all duration-200 bg-brand-500 hover:bg-brand-hover"
              >
                Go to Login
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-700">New Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    className="input-dark mt-1 block w-full px-4 py-3 pr-12"
                    value={password}
                    onChange={(e) => {
                      setError('');
                      setPassword(e.target.value);
                    }}
                    disabled={isLoading}
                    placeholder="Enter new password"
                    minLength={8}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-600 hover:text-slate-900 focus:outline-none"
                    disabled={isLoading}
                  >
                    {showPassword ? (
                      <EyeOff size={20} className="cursor-pointer" />
                    ) : (
                      <Eye size={20} className="cursor-pointer" />
                    )}
                  </button>
                </div>
                <p className="text-xs text-slate-600">Password must be at least 8 characters long</p>
              </div>
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-700">Confirm Password</label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    className="input-dark mt-1 block w-full px-4 py-3 pr-12"
                    value={confirmPassword}
                    onChange={(e) => {
                      setError('');
                      setConfirmPassword(e.target.value);
                    }}
                    disabled={isLoading}
                    placeholder="Confirm new password"
                    minLength={8}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-600 hover:text-slate-900 focus:outline-none"
                    disabled={isLoading}
                  >
                    {showConfirmPassword ? (
                      <EyeOff size={20} className="cursor-pointer" />
                    ) : (
                      <Eye size={20} className="cursor-pointer" />
                    )}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={isLoading}
                className={`w-full px-6 py-3.5 text-base font-bold text-brand-contrast rounded-xl transition-all duration-200 shadow-lg shadow-brand-500/20 ${isLoading
                  ? 'opacity-50 cursor-not-allowed bg-brand-500'
                  : 'bg-brand-500 hover:bg-brand-hover'
                }`}
              >
                {isLoading ? (
                  <span className="flex items-center justify-center">
                    <Loader2 className="animate-spin -ml-1 mr-2 h-4 w-4 text-brand-contrast" />
                    Resetting...
                  </span>
                ) : 'Reset Password'}
              </button>
              <div className="text-center mt-4">
                <button
                  type="button"
                  onClick={() => navigate('/admin/login')}
                  className="text-sm text-slate-600 hover:text-slate-900 font-medium hover:underline focus:outline-none"
                  disabled={isLoading}
                >
                  Back to Login
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default ResetPassword;

