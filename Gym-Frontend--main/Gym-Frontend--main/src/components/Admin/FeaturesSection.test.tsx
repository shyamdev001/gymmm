import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FeaturesSection from './FeaturesSection';

const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../store/useDialogStore', () => ({ uiConfirm: confirm }));

describe('the features page in settings', () => {
  test('each feature is a labelled switch showing whether it is on', () => {
    render(<FeaturesSection features={{ store: false }} onSave={vi.fn()} isSaving={false} />);
    expect(screen.getByRole('switch', { name: /the shop/i })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: /fingerprint check-in/i })).toHaveAttribute('aria-checked', 'true');
  });

  test('flipping a switch saves just that change', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<FeaturesSection features={{}} onSave={onSave} isSaving={false} />);
    await userEvent.click(screen.getByRole('switch', { name: /personal training/i }));
    expect(onSave).toHaveBeenCalledWith({ features: { personalTraining: false } });
  });

  test('while a change is saving, the switches wait', async () => {
    const onSave = vi.fn();
    render(<FeaturesSection features={{}} onSave={onSave} isSaving />);
    await userEvent.click(screen.getByRole('switch', { name: /the shop/i }));
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('fingerprint check-in only at the gym', () => {
  const gps = (latitude: number, longitude: number, accuracy: number) => vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
    geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude, longitude, accuracy } } as GeolocationPosition) },
  }));

  test('with no spot saved yet, the owner saves where they stand, and the check turns on', async () => {
    gps(18.5204, 73.8567, 12);
    const onSave = vi.fn();
    render(<FeaturesSection features={{}} onSave={onSave} isSaving={false} />);
    await userEvent.click(screen.getByRole('button', { name: /save this spot as the gym/i }));
    expect(onSave).toHaveBeenCalledWith({ geofence: { enabled: true, latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 } });
    vi.unstubAllGlobals();
  });

  test('a rough location is not saved, and the owner is told why', async () => {
    gps(18.5204, 73.8567, 400);
    const onSave = vi.fn();
    render(<FeaturesSection features={{}} onSave={onSave} isSaving={false} />);
    await userEvent.click(screen.getByRole('button', { name: /save this spot as the gym/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/rough/i);
    expect(onSave).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test('once saved, the check can be turned off and the distance changed', async () => {
    const onSave = vi.fn();
    const geofence = { enabled: true, latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 };
    render(<FeaturesSection features={{}} geofence={geofence} onSave={onSave} isSaving={false} />);
    await userEvent.click(screen.getByRole('switch', { name: /only at the gym/i }));
    expect(onSave).toHaveBeenLastCalledWith({ geofence: { enabled: false } });
    await userEvent.selectOptions(screen.getByLabelText(/how far/i), '200');
    expect(onSave).toHaveBeenLastCalledWith({ geofence: { radiusMeters: 200 } });
  });

  test('with fingerprint check-in off, the location setting is not shown', () => {
    render(<FeaturesSection features={{ checkinFingerprint: false }} onSave={vi.fn()} isSaving={false} />);
    expect(screen.queryByRole('button', { name: /save this spot/i })).not.toBeInTheDocument();
  });

  test('moving an existing spot asks first, and keeps "only at the gym" as it was', async () => {
    gps(18.6, 73.9, 10);
    const onSave = vi.fn();
    const geofence = { enabled: false, latitude: 18.5204, longitude: 73.8567, radiusMeters: 200 };
    render(<FeaturesSection features={{}} geofence={geofence} onSave={onSave} isSaving={false} />);
    confirm.mockResolvedValueOnce(false);
    await userEvent.click(screen.getByRole('button', { name: /save this spot again/i }));
    expect(confirm).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /save this spot again/i }));
    expect(onSave).toHaveBeenCalledWith({ geofence: { enabled: false, latitude: 18.6, longitude: 73.9, radiusMeters: 200 } });
    vi.unstubAllGlobals();
  });
});
