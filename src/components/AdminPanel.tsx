import GuardManagement from './GuardManagement';
import ParkingPoster from './ParkingPoster';
import { useState, useEffect } from 'react';
import { listParkingConfigs, createParkingConfig, deleteParkingConfig, listReservations, listResidents, updateResident, deleteResident, cancelReservation } from '../lib/graphql';
import { generateClient } from 'aws-amplify/api';

const graphqlClient = generateClient({ authMode: 'userPool' });

interface AdminPanelProps {
  user: any;
  buildingName?: string;
}

interface Parking {
  id: string;
  name: string;
  totalSpots: number;
  createdAt: string;
  updatedAt: string;
}

interface Resident {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  building?: string;
  floor?: string;
  unitNumber?: string;
  plate?: string;
  userId: string;
  householdId: string; // Required - shared by all household members
}

interface Reservation {
  id: string;
  residentId: string;
  householdId: string; // Household code instead of residentCode
  residentFloor?: string;
  residentPlate?: string;
  guestPlate: string;
  guestMobile: string;
  guestEmail: string;
  startTime: string;
  endTime: string;
  createdAt: string;
  status?: string;
  deletedAt?: string;
}

export default function AdminPanel({ user, buildingName }: AdminPanelProps) {
  const [parkings, setParkings] = useState<Parking[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [residents, setResidents] = useState<Resident[]>([]);
  const [parkingName, setParkingName] = useState('');
  const [totalSpots, setTotalSpots] = useState<number>(20);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [showAddTimeModal, setShowAddTimeModal] = useState(false);
  const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
  const [additionalHours, setAdditionalHours] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<'reservations' | 'parkings' | 'logs' | 'residents' | 'guards' | 'poster'>('reservations');
  const [, setRefreshInterval] = useState<ReturnType<typeof setInterval> | null>(null);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [sortBy, setSortBy] = useState<'time-remaining' | 'plate' | 'start'>('time-remaining');
  
  // Info modal state
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [infoReservation, setInfoReservation] = useState<Reservation | null>(null);
  
  // Resident management states
  const [showResidentModal, setShowResidentModal] = useState(false);
  const [editingResident, setEditingResident] = useState<Resident | null>(null);
  const [residentForm, setResidentForm] = useState({
    email: '',
    name: '',
    phone: '',
    building: '',
    floor: '',
    unitNumber: '',
    plate: '',
    householdId: '',
    userId: ''
  });

  useEffect(() => {
    loadData();
    
    // Update current time every second for countdown
    const timeInterval = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    
    // Auto-refresh every 30 seconds
    const dataInterval = setInterval(() => {
      loadReservations();
    }, 30000);
    setRefreshInterval(dataInterval);

    return () => {
      clearInterval(timeInterval);
      if (dataInterval) clearInterval(dataInterval);
    };
  }, []);

  const loadData = async () => {
    await Promise.all([loadParkings(), loadReservations(), loadResidents()]);
  };

  const loadParkings = async () => {
    try {
      const data = await listParkingConfigs();
      if (data) {
        setParkings(data.map((item: any) => ({
          id: item.id,
          name: item.name || 'Unnamed Parking',
          totalSpots: item.totalSpots || 0,
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: item.updatedAt || new Date().toISOString()
        })));
      }
    } catch (error) {
      console.error('Error loading parkings:', error);
    }
  };

  const loadResidents = async () => {
    try {
      const data = await listResidents();
      if (data) {
        setResidents(data.map((item: any) => ({
          id: item.id,
          email: item.email || '',
          name: item.name,
          phone: item.phone,
          building: item.building,
          floor: item.floor,
          unitNumber: item.unitNumber,
          plate: item.plate,
          householdId: item.householdId || item.residentCode || '',
          userId: item.userId || ''
        })));
      }
    } catch (error: any) {
      console.error('Error loading residents:', error);
      console.error('Error details:', JSON.stringify(error, null, 2));
      if (error.errors) {
        console.error('GraphQL Errors:', error.errors);
      }
    }
  };

  const loadReservations = async () => {
    try {
      const data = await listReservations();
      if (data) {
        setReservations(data.map((item: any) => ({
          status: item.status,
          deletedAt: item.deletedAt,
          id: item.id,
          residentId: item.residentId || '',
          householdId: item.householdId || item.residentCode || '',
          residentFloor: item.residentFloor,
          residentPlate: item.residentPlate,
          guestPlate: item.guestPlate || '',
          guestMobile: item.guestMobile || '',
          guestEmail: item.guestEmail || '',
          startTime: item.startTime || '',
          endTime: item.endTime || '',
          createdAt: item.createdAt || ''
        })));
      }
    } catch (error) {
      console.error('Error loading reservations:', error);
    }
  };

  const handleCreateParking = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage('');

    try {
      await createParkingConfig({
        name: parkingName,
        totalSpots,
        updatedBy: user?.userId || 'admin',
      });

      setMessage(`✅ Parking "${parkingName}" created successfully`);
      setParkingName('');
      setTotalSpots(20);
      setShowModal(false);
      loadParkings();
      
      setTimeout(() => setMessage(''), 3000);
    } catch (error: any) {
      console.error('Create parking error:', error);
      setMessage(`❌ Error: ${error.errors?.[0]?.message || error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelReservation = async (reservation: Reservation) => {
    if (!confirm(`Delete reservation for ${reservation.guestPlate}?\nThis will mark it as cancelled and free up the spot.`)) return;
    
    setLoading(true);
    try {
      console.log('🔍 Cancelling reservation:', reservation.id);
      const result = await cancelReservation(reservation.id);
      console.log('✅ Cancel successful:', result);
      
      setMessage('✅ Reservation deleted successfully');
      loadReservations();
      setTimeout(() => setMessage(''), 3000);
    } catch (error: any) {
      console.error('❌ Error cancelling reservation:', error);
      console.error('📋 Error details:', JSON.stringify(error, null, 2));
      if (error.errors) {
        console.error('🚨 GraphQL Errors:', error.errors);
      }
      setMessage(`❌ Error: ${error.message || 'Failed to delete'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleAddTime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReservation) return;
    
    setLoading(true);
    try {
      const currentEnd = new Date(selectedReservation.endTime);
      const newEnd = new Date(currentEnd.getTime() + additionalHours * 3600000);
      
      const mutation = `
        mutation UpdateReservation($input: UpdateReservationInput!) {
          updateReservation(input: $input) {
            id
            endTime
          }
        }
      `;
      
      await graphqlClient.graphql({
        query: mutation,
        variables: {
          input: {
            id: selectedReservation.id,
            endTime: newEnd.toISOString()
          }
        }
      });
      
      setMessage(`✅ Added ${additionalHours}h to ${selectedReservation.guestPlate}`);
      setShowAddTimeModal(false);
      setSelectedReservation(null);
      setAdditionalHours(1);
      loadReservations();
      setTimeout(() => setMessage(''), 3000);
    } catch (error: any) {
      console.error('Error adding time:', error);
      setMessage(`❌ Error: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Resident Management Functions

  const handleExportCSV = async () => {
    setLoading(true);
    setMessage('');
    
    try {
      const query = `
        query ExportResidentsCSV {
          exportResidentsCSV
        }
      `;
      
      const response: any = await graphqlClient.graphql({ query });
      const csvData = response.data.exportResidentsCSV;
      
      // Create blob and download
      const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `residents-${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      
      setMessage('✅ CSV exported successfully');
    } catch (error: any) {
      console.error('Export error:', error);
      setMessage(`❌ Export failed: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleImportCSV = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    
    setLoading(true);
    setMessage('');
    
    try {
      // Read file
      const text = await file.text();
      
      // Call import mutation
      const mutation = `
        mutation ImportResidentsCSV($csvData: String!) {
          importResidentsCSV(csvData: $csvData) {
            success
            created
            updated
            failed
            errors
            message
            credentials {
              email
              residentCode
              tempPassword
            }
          }
        }
      `;
      
      const response: any = await graphqlClient.graphql({
        query: mutation,
        variables: { csvData: text }
      });
      
      const result = response.data.importResidentsCSV;
      if (result.credentials?.length) {
        const csv = ['email,residentCode,tempPassword', ...result.credentials.map((row: any) => [row.email, row.residentCode, row.tempPassword].map(value => '"' + String(value).replace(/"/g, '""') + '"').join(','))].join('\n');
        const downloadUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const download = document.createElement('a');
        download.href = downloadUrl;
        download.download = 'new-resident-credentials.csv';
        document.body.appendChild(download);
        download.click();
        download.remove();
        URL.revokeObjectURL(downloadUrl);
      }
      await loadResidents();
      
      if (result.success) {
        setMessage(`✅ ${result.message}`);
        // Only reload if import was successful
        await loadResidents();
      } else {
        let errorMsg = `⚠️ ${result.message}`;
        if (result.errors && result.errors.length > 0) {
          errorMsg += '\n\nErrors:\n' + result.errors.slice(0, 5).join('\n');
        }
        setMessage(errorMsg);
      }
      
    } catch (error: any) {
      console.error('Import error:', error);
      setMessage(`❌ Import failed: ${error.message}`);
    } finally {
      setLoading(false);
      // Reset file input
      event.target.value = '';
    }
  };

  const handleOpenResidentModal = (resident?: Resident) => {
    if (resident) {
      // Edit mode
      setEditingResident(resident);
      setResidentForm({
        email: resident.email,
        name: resident.name || '',
        phone: resident.phone || '',
        building: resident.building || '',
        floor: resident.floor || '',
        unitNumber: resident.unitNumber || '',
        plate: resident.plate || '',
        householdId: resident.householdId,
        userId: resident.userId
      });
    } else {
      // The server assigns the household code.
      setEditingResident(null);
      setResidentForm({
        email: '',
        name: '',
        phone: '',
        building: '',
        floor: '',
        unitNumber: '',
        plate: '',
        householdId: '', // Server generated
        userId: ''
      });
    }
    setShowResidentModal(true);
  };

  const handleCloseResidentModal = () => {
    setShowResidentModal(false);
    setEditingResident(null);
    setResidentForm({
      email: '',
      name: '',
      phone: '',
      building: '',
      floor: '',
      unitNumber: '',
      plate: '',
      householdId: '',
      userId: ''
    });
  };

  const handleSaveResident = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage('');

    try {
      if (editingResident) {
        // Update existing resident (no Cognito changes)
        await updateResident({
          id: editingResident.id,
          email: residentForm.email,
          name: residentForm.name,
          phone: residentForm.phone,
          building: residentForm.building,
          floor: residentForm.floor,
          unitNumber: residentForm.unitNumber,
          plate: residentForm.plate,
        });
        setMessage('✅ Resident updated successfully');
      } else {
        // Create new resident WITH Cognito user via GraphQL mutation
        const mutation = `
          mutation CreateResidentWithCognito($input: CreateResidentWithCognitoInput!) {
            createResidentWithCognito(input: $input) {
              id
              email
              name
              phone
              building
              floor
              unitNumber
              plate
              householdId
              userId
              tempPassword
              message
              createdAt
              updatedAt
            }
          }
        `;
        
        const response: any = await graphqlClient.graphql({
          query: mutation,
          variables: {
            input: {
              email: residentForm.email,
              name: residentForm.name,
              phone: residentForm.phone,
              building: residentForm.building,
              floor: residentForm.floor,
              unitNumber: residentForm.unitNumber,
              plate: residentForm.plate,

            }
          }
        });
        
        const result = response.data?.createResidentWithCognito;
        
        if (!result) {
          throw new Error('No response data from server');
        }
        
        const householdId = result.householdId || 'N/A';
        const tempPassword = result.tempPassword || 'N/A';
        
        setMessage(`✅ Resident created successfully!\n\n🔑 Resident Code: ${householdId}\n🔐 Temporary Password: ${tempPassword}\n\n📧 Please share these credentials with the resident.`);
      }

      handleCloseResidentModal();
      loadResidents();
      setTimeout(() => setMessage(''), 15000); // Show for 15 seconds for credentials
    } catch (error: any) {
      console.error('Error saving resident:', error);
      setMessage(`❌ Error: ${error.errors?.[0]?.message || error.message || error}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteResident = async (resident: Resident) => {
    if (!confirm(`Delete resident ${resident.email}?\nThis action cannot be undone.`)) return;
    
    setLoading(true);
    try {
      await deleteResident(resident.id);
      setMessage('✅ Resident deleted successfully');
      loadResidents();
      setTimeout(() => setMessage(''), 3000);
    } catch (error: any) {
      console.error('Error deleting resident:', error);
      setMessage(`❌ Error: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteParking = async (parking: Parking) => {
    if (!confirm(`Delete parking "${parking.name}"?\nThis action cannot be undone.`)) return;
    
    setLoading(true);
    try {
      await deleteParkingConfig(parking.id);
      setMessage(`✅ Parking "${parking.name}" deleted successfully`);
      loadParkings();
      setTimeout(() => setMessage(''), 3000);
    } catch (error: any) {
      console.error('Error deleting parking:', error);
      setMessage(`❌ Error: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Group residents by household for display
  const groupResidentsByHousehold = () => {
    const grouped = new Map<string, Resident[]>();
    
    residents.forEach(resident => {
      const householdId = resident.householdId || 'no-household';
      if (!grouped.has(householdId)) {
        grouped.set(householdId, []);
      }
      grouped.get(householdId)!.push(resident);
    });
    
    // Sort households by building-floor-unit
    return Array.from(grouped.entries()).sort((a, b) => {
      if (a[0] === 'no-household') return 1;
      if (b[0] === 'no-household') return -1;
      return a[0].localeCompare(b[0]);
    });
  };

  const getHouseholdColor = (_householdId: string, index: number) => {
    const colors = [
      '#3b82f6', // blue
      '#10b981', // green
      '#f59e0b', // amber
      '#ef4444', // red
      '#8b5cf6', // purple
      '#ec4899', // pink
      '#06b6d4', // cyan
      '#84cc16', // lime
    ];
    return colors[index % colors.length];
  };

  const handleUpdateParkingSpots = async (parking: Parking, change: number) => {
    const newTotal = parking.totalSpots + change;
    
    if (newTotal < 1) {
      setMessage('❌ Total spots cannot be less than 1');
      setTimeout(() => setMessage(''), 2000);
      return;
    }

    setLoading(true);
    try {
      const mutation = `
        mutation UpdateParkingConfig($input: UpdateParkingConfigInput!) {
          updateParkingConfig(input: $input) {
            id
            name
            totalSpots
          }
        }
      `;
      
      await graphqlClient.graphql({
        query: mutation,
        variables: {
          input: {
            id: parking.id,
            totalSpots: newTotal
          }
        }
      });
      
      setMessage(`✅ Updated "${parking.name}" spots to ${newTotal}`);
      loadParkings();
      setTimeout(() => setMessage(''), 2000);
    } catch (error: any) {
      console.error('Error updating parking:', error);
      setMessage(`❌ Error: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const getReservationStatus = (endTime: string) => {
    const now = new Date();
    const end = new Date(endTime);
    
    if (end < now) {
      return 'expired';
    } else if (end.getTime() - now.getTime() < 3600000) {
      return 'ending-soon';
    }
    return 'active';
  };

  const getResidentInfo = (residentId: string) => {
    const resident = residents.find(r => r.id === residentId);
    if (resident) {
      return {
        name: resident.building && resident.unitNumber 
          ? `${resident.building} - Unit ${resident.unitNumber}`
          : resident.email.split('@')[0],
        code: resident.householdId,
        floor: resident.floor,
        building: resident.building,
        unitNumber: resident.unitNumber
      };
    }
    
    // If not found in residents, try to get from reservation itself
    const reservation = reservations.find(r => r.residentId === residentId);
    if (reservation && reservation.householdId) {
      return {
        name: reservation.residentFloor 
          ? `Floor ${reservation.residentFloor}` 
          : 'Resident',
        code: reservation.householdId,
        floor: reservation.residentFloor,
        building: undefined,
        unitNumber: undefined
      };
    }
    
    return {
      name: 'Unknown Resident',
      code: residentId.substring(0, 8),
      floor: undefined,
      building: undefined,
      unitNumber: undefined
    };
  };

  const getTimeRemaining = (endTime: string) => {
    const now = currentTime;
    const end = new Date(endTime);
    const diff = end.getTime() - now.getTime();
    
    if (diff <= 0) {
      return 'Expired';
    }
    
    const hours = Math.floor(diff / 3600000);
    const minutes = Math.floor((diff % 3600000) / 60000);
    const seconds = Math.floor((diff % 60000) / 1000);
    
    if (hours > 0) {
      return (
        <div className="time-display">
          <div className="time-hours">{hours}h {minutes}m</div>
          <div className="time-seconds">{seconds}s</div>
        </div>
      );
    } else if (minutes > 0) {
      return (
        <div className="time-display">
          <div className="time-minutes">{minutes}m</div>
          <div className="time-seconds">{seconds}s</div>
        </div>
      );
    } else {
      return `${seconds}s`;
    }
  };

  const getActiveReservations = () => {
    const now = new Date();
    let active = reservations.filter(r => !r.deletedAt && r.status?.toUpperCase() !== 'CANCELLED' && new Date(r.startTime) <= now && new Date(r.endTime) > now);
    
    // Sort by selected criteria
    if (sortBy === 'time-remaining') {
      active = active.sort((a, b) => 
        new Date(a.endTime).getTime() - new Date(b.endTime).getTime()
      );
    } else if (sortBy === 'plate') {
      active = active.sort((a, b) => a.guestPlate.localeCompare(b.guestPlate));
    } else if (sortBy === 'start') {
      active = active.sort((a, b) => 
        new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
      );
    }
    
    return active;
  };

  const getAllReservationsForLogs = () => {
    return [...reservations].sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  };

  const getParkingStats = () => {
    const activeRes = getActiveReservations();
    const totalSpots = parkings.reduce((sum, p) => sum + p.totalSpots, 0);
    const occupiedSpots = activeRes.length;
    const availableSpots = Math.max(0, totalSpots - occupiedSpots);
    
    return {
      totalParkings: parkings.length,
      totalSpots,
      occupiedSpots,
      availableSpots,
      occupancyRate: totalSpots > 0 ? Math.round((occupiedSpots / totalSpots) * 100) : 0
    };
  };

  const stats = getParkingStats();
  const activeReservations = getActiveReservations();
  const allReservations = getAllReservationsForLogs();

  return (
    <div className="admin-dashboard">
      {/* Header */}
      <div className="dashboard-header">
        <div>
          <h1>Admin Dashboard</h1>
          <p className="user-email">👤 {user?.signInDetails?.loginId || 'Admin'}</p>
        </div>
        <button 
          className="btn-create-parking"
          onClick={() => setShowModal(true)}
        >
          + New Parking
        </button>
      </div>

      {/* Statistics Cards */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-icon">🅿️</div>
          <div className="stat-content">
            <div className="stat-value">{stats.totalParkings}</div>
            <div className="stat-label">Total Parkings</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">📊</div>
          <div className="stat-content">
            <div className="stat-value">{stats.totalSpots}</div>
            <div className="stat-label">Total Spots</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">🚗</div>
          <div className="stat-content">
            <div className="stat-value">{stats.occupiedSpots}</div>
            <div className="stat-label">Occupied</div>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon">✅</div>
          <div className="stat-content">
            <div className="stat-value">{stats.availableSpots}</div>
            <div className="stat-label">Available</div>
          </div>
        </div>

        <div className="stat-card stat-card-wide">
          <div className="stat-icon">📈</div>
          <div className="stat-content">
            <div className="stat-value">{stats.occupancyRate}%</div>
            <div className="stat-label">Occupancy Rate</div>
          </div>
          <div className="progress-bar">
            <div 
              className="progress-fill" 
              style={{ width: `${stats.occupancyRate}%` }}
            ></div>
          </div>
        </div>
      </div>

      {/* Message */}
      {message && (
        <div className={`alert ${message.includes('✅') ? 'alert-success' : 'alert-error'}`}>
          {message}
        </div>
      )}

      {/* Tabs */}
      <div className="tabs">
        <button 
          className={`tab ${activeTab === 'reservations' ? 'tab-active' : ''}`}
          onClick={() => setActiveTab('reservations')}
        >
          🚗 Active Reservations ({activeReservations.length})
        </button>
        <button 
          className={`tab ${activeTab === 'logs' ? 'tab-active' : ''}`}
          onClick={() => setActiveTab('logs')}
        >
          📋 All Logs ({allReservations.length})
        </button>
        <button 
          className={`tab ${activeTab === 'residents' ? 'tab-active' : ''}`}
          onClick={() => setActiveTab('residents')}
        >
          👥 Residents ({residents.length})
        </button>
        <button 
          className={`tab ${activeTab === 'parkings' ? 'tab-active' : ''}`}
          onClick={() => setActiveTab('parkings')}
        >
          🅿️ Parkings ({parkings.length})
        </button>
        <button className={`tab ${activeTab === 'guards' ? 'tab-active' : ''}`} onClick={() => setActiveTab('guards')}>Guard Accounts</button>
        <button className={`tab ${activeTab === 'poster' ? 'tab-active' : ''}`} onClick={() => setActiveTab('poster')}>Entrance QR &amp; Poster</button>
      </div>

      {/* Tab Content */}
      <div className="tab-content">
        {activeTab === 'poster' ? <ParkingPoster buildingName={buildingName || parkings[0]?.name || 'Guest Parking'} /> : activeTab === 'guards' ? <GuardManagement /> : activeTab === 'reservations' ? (
          <div className="reservations-section">
            <div className="section-header">
              <h2>Active Reservations</h2>
              <div className="header-actions">
                <select 
                  className="sort-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                >
                  <option value="time-remaining">⏱️ Time Remaining</option>
                  <option value="plate">🚗 Plate Number</option>
                  <option value="start">📅 Recently Added</option>
                </select>
                <button className="btn-refresh" onClick={loadReservations}>
                  🔄 Refresh
                </button>
              </div>
            </div>

            {activeReservations.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🚗</div>
                <h3>No Active Reservations</h3>
                <p>All parking spots are currently available</p>
              </div>
            ) : (
              <div className="reservations-table-container" style={{ width: '100%' }}>
                <table className="reservations-table" style={{ width: '100%', tableLayout: 'fixed' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '12%' }}>Plate</th>
                      <th style={{ width: '12%' }}>Resident Code</th>
                      <th style={{ width: '18%' }}>Host</th>
                      <th style={{ width: '14%' }}>Parking</th>
                      <th style={{ width: '14%' }}>Started</th>
                      <th style={{ width: '8%' }}>Duration</th>
                      <th style={{ width: '10%' }}>Remaining</th>
                      <th style={{ width: '12%' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeReservations.map((reservation) => {
                      const status = getReservationStatus(reservation.endTime);
                      const timeRemaining = getTimeRemaining(reservation.endTime);
                      const residentInfo = getResidentInfo(reservation.residentId);
                      const startTime = new Date(reservation.startTime);
                      const endTime = new Date(reservation.endTime);
                      const durationHours = Math.round((endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60));
                      
                      return (
                        <tr key={reservation.id} className={`reservation-row status-${status}`}>
                          <td data-label="Plate" className="plate-cell">
                            <strong style={{ fontSize: '15px' }}>{reservation.guestPlate}</strong>
                          </td>
                          <td data-label="Resident Code" style={{ fontSize: '13px' }}>
                            <strong style={{ color: '#818cf8' }}>
                              {reservation.householdId || residentInfo.code || 'N/A'}
                            </strong>
                          </td>
                          <td data-label="Host">
                            <div style={{ fontSize: '13px' }}>
                              <div><strong>{residentInfo.building || '-'}</strong></div>
                              {residentInfo.unitNumber && (
                                <small style={{ fontSize: '11px' }}>Unit {residentInfo.unitNumber}</small>
                              )}
                            </div>
                          </td>
                          <td data-label="Parking" style={{ fontSize: '13px' }}>
                            {parkings.length > 0 ? parkings[0].name : 'N/A'}
                          </td>
                          <td data-label="Started" style={{ fontSize: '12px' }}>
                            {startTime.toLocaleString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </td>
                          <td data-label="Duration">
                            <span className="duration-badge" style={{ fontSize: '12px' }}>{durationHours}h</span>
                          </td>
                          <td data-label="Remaining" className="time-remaining-cell">
                            <div className={`countdown ${status === 'ending-soon' ? 'countdown-warning' : ''} ${status === 'expired' ? 'countdown-expired' : ''}`} style={{ fontSize: '13px' }}>
                              {timeRemaining}
                            </div>
                          </td>
                          <td data-label="Actions">
                            <div className="action-buttons" >
                              <button
                                className="btn-action btn-info"
                                onClick={() => {
                                  setInfoReservation(reservation);
                                  setShowInfoModal(true);
                                }}
                                title="View details"
                                style={{ backgroundColor: '#3b82f6', fontSize: '16px', padding: '6px 10px' }}
                              >
                                ℹ️
                              </button>
                              <button
                                className="btn-action btn-add-time"
                                onClick={() => {
                                  setSelectedReservation(reservation);
                                  setShowAddTimeModal(true);
                                }}
                                title="Add more time"
                                style={{ fontSize: '16px', padding: '6px 10px' }}
                              >
                                ⏱️
                              </button>
                              <button
                                className="btn-action btn-delete"
                                onClick={() => handleCancelReservation(reservation)}
                                title="Delete reservation"
                                style={{ fontSize: '16px', padding: '6px 10px' }}
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : activeTab === 'logs' ? (
          <div className="logs-section">
            <div className="section-header">
              <h2>All Reservation Logs</h2>
              <p className="section-subtitle">Complete history of all parking reservations</p>
            </div>

            <div className="logs-table-container" style={{ width: '100%' }}>
              <table className="reservations-table" style={{ width: '100%', tableLayout: 'fixed' }}>
                <thead>
                  <tr>
                    <th style={{ width: '12%' }}>Status</th>
                    <th style={{ width: '15%' }}>Plate</th>
                    <th style={{ width: '20%' }}>Resident</th>
                    <th style={{ width: '15%' }}>Started</th>
                    <th style={{ width: '15%' }}>Ended</th>
                    <th style={{ width: '10%' }}>Duration</th>
                    <th style={{ width: '13%' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {allReservations.map((reservation) => {
                    const start = new Date(reservation.startTime);
                    const end = new Date(reservation.endTime);
                    const now = new Date();
                    const isExpired = end < now;
                    const isCancelled = !!reservation.deletedAt || reservation.status?.toUpperCase() === 'CANCELLED';
                    const duration = Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60));
                    const residentInfo = getResidentInfo(reservation.residentId);
                    
                    return (
                      <tr key={reservation.id} className={`log-row ${isExpired ? 'log-expired' : 'log-active'}`}>
                        <td data-label="Status">
                          {isCancelled ? (<span className="status-badge">Cancelled</span>) : isExpired ? (
                            <span className="status-badge status-expired" style={{ fontSize: '11px', padding: '3px 8px' }}>
                              ✅ Done
                            </span>
                          ) : (
                            <span className="status-badge status-active" style={{ fontSize: '11px', padding: '3px 8px' }}>
                              🚗 Active
                            </span>
                          )}
                        </td>
                        <td data-label="Plate" className="plate-cell">
                          <strong style={{ fontSize: '15px' }}>{reservation.guestPlate}</strong>
                        </td>
                        <td data-label="Resident">
                          <div style={{ fontSize: '13px' }}>
                            <div><strong>{residentInfo.name}</strong></div>
                            {residentInfo.floor && (
                              <small style={{ fontSize: '11px' }}>Floor {residentInfo.floor}</small>
                            )}
                          </div>
                        </td>
                        <td data-label="Started" style={{ fontSize: '12px' }}>{start.toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}</td>
                        <td data-label="Ended" style={{ fontSize: '12px' }} className={isExpired ? '' : 'in-progress'}>
                          {end.toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                          {!isExpired && <span className="pulse-dot"></span>}
                        </td>
                        <td data-label="Duration"><span className="duration-badge" style={{ fontSize: '12px' }}>{duration}h</span></td>
                        <td data-label="Actions">
                          <button
                            className="btn-action btn-info"
                            onClick={() => {
                              setInfoReservation(reservation);
                              setShowInfoModal(true);
                            }}
                            title="View details"
                            style={{ backgroundColor: '#3b82f6', width: '100%', fontSize: '16px', padding: '6px' }}
                          >
                            ℹ️
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : activeTab === 'residents' ? (
          <div className="residents-section">
            <div className="section-header">
              <h2>Resident Management</h2>
              <div className="header-actions">
                <button 
                  className="btn-secondary"
                  onClick={handleExportCSV}
                  disabled={loading}
                >
                  📥 Export CSV
                </button>
                <button 
                  className="btn-secondary"
                  onClick={() => document.getElementById('csv-file-input')?.click()}
                  disabled={loading}
                >
                  📤 Import CSV
                </button>
                <input
                  id="csv-file-input"
                  type="file"
                  accept=".csv"
                  style={{display: 'none'}}
                  onChange={handleImportCSV}
                />
                <button 
                  className="btn-create-parking"
                  onClick={() => handleOpenResidentModal()}
                >
                  + Add Resident
                </button>
              </div>
            </div>

            {residents.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">👥</div>
                <h3>No Residents</h3>
                <p>Click "Add Resident" to create your first resident</p>
              </div>
            ) : (
              <div className="residents-table-container">
                <table className="reservations-table residents-table">
                  <thead>
                    <tr>
                      <th>Household</th>
                      <th>Building</th>
                      <th>Floor</th>
                      <th>Unit</th>
                      <th>Resident Code</th>
                      <th>Resident Name</th>
                      <th>Phone</th>
                      <th>Email</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupResidentsByHousehold().map(([householdId, householdMembers], householdIndex) => (
                      householdMembers.map((resident, memberIndex) => {
                        const isFirstInHousehold = memberIndex === 0;
                        const householdColor = getHouseholdColor(householdId, householdIndex);
                        const memberCount = householdMembers.length;
                        
                        return (
                          <tr 
                            key={resident.id} 
                            className="resident-row"
                            style={{
                              borderLeft: householdId !== 'no-household' ? `4px solid ${householdColor}` : 'none'
                            }}
                          >
                            <td data-label="Household">
                              {isFirstInHousehold && householdId !== 'no-household' ? (
                                <div className="household-cell">
                                  <div 
                                    className="household-badge"
                                    style={{ backgroundColor: householdColor }}
                                  >
                                    🏠 {memberCount} {memberCount === 1 ? 'member' : 'members'}
                                  </div>
                                  <small style={{ color: '#6b7280', fontSize: '11px' }}>
                                    {householdId}
                                  </small>
                                </div>
                              ) : householdId === 'no-household' ? (
                                <span style={{ color: '#9ca3af' }}>—</span>
                              ) : (
                                <div style={{ paddingLeft: '20px', color: '#9ca3af' }}>↳</div>
                              )}
                            </td>
                            <td data-label="Building">
                              <strong>{resident.building || '-'}</strong>
                            </td>
                            <td data-label="Floor">
                              <strong>{resident.floor || '-'}</strong>
                            </td>
                            <td data-label="Unit">
                              <strong>{resident.unitNumber || '-'}</strong>
                            </td>
                            <td data-label="Resident Code">
                              <strong style={{ color: '#818cf8', fontFamily: 'monospace' }}>
                                {resident.householdId || '-'}
                              </strong>
                            </td>
                            <td data-label="Resident Name">
                              {resident.name || resident.email.split('@')[0]}
                            </td>
                            <td data-label="Phone">
                              {resident.phone || '-'}
                            </td>
                            <td data-label="Email">
                              {resident.email}
                            </td>
                            <td data-label="Actions">
                              <div className="action-buttons">
                                <button
                                  className="btn-action btn-edit"
                                  onClick={() => handleOpenResidentModal(resident)}
                                  title="Edit resident"
                                >
                                  ✏️ Edit
                                </button>
                                <button
                                  className="btn-action btn-delete"
                                  onClick={() => handleDeleteResident(resident)}
                                  title="Delete resident"
                                >
                                  🗑️ Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="parkings-section">
            <h2>Parking Locations</h2>
            {parkings.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">🅿️</div>
                <h3>No Parkings Created</h3>
                <p>Click "New Parking" to create your first parking location</p>
              </div>
            ) : (
              <div className="parkings-grid">
                {parkings.map((parking) => {
                  // Count all active reservations (not per parking - we don't track that)
                  const occupied = activeReservations.length;
                  const available = parking.totalSpots - occupied;
                  const occupancyRate = parking.totalSpots > 0 ? Math.round((occupied / parking.totalSpots) * 100) : 0;

                  return (
                    <div key={parking.id} className="parking-card">
                      <div className="parking-card-header">
                        <h3>{parking.name || 'Unnamed Parking'}</h3>
                        <div className="parking-card-actions">
                          <span className={`parking-status ${available > 0 ? 'available' : 'full'}`}>
                            {available > 0 ? '🟢 Available' : '🔴 Full'}
                          </span>
                          <button
                            className="btn-action btn-delete btn-small"
                            onClick={() => handleDeleteParking(parking)}
                            title="Delete parking"
                          >
                            🗑️
                          </button>
                        </div>
                      </div>
                      
                      <div className="parking-stats">
                        <div className="parking-stat">
                          <span className="label">Total Spots</span>
                          <div className="spot-controls">
                            <button
                              className="btn-spot-control"
                              onClick={() => handleUpdateParkingSpots(parking, -1)}
                              disabled={parking.totalSpots <= occupied}
                              title="Decrease spots"
                            >
                              −
                            </button>
                            <span className="value">{parking.totalSpots}</span>
                            <button
                              className="btn-spot-control"
                              onClick={() => handleUpdateParkingSpots(parking, 1)}
                              title="Increase spots"
                            >
                              +
                            </button>
                          </div>
                        </div>
                        <div className="parking-stat">
                          <span className="label">Occupied</span>
                          <span className="value">{occupied}</span>
                        </div>
                        <div className="parking-stat">
                          <span className="label">Available</span>
                          <span className="value">{available}</span>
                        </div>
                      </div>

                      <div className="parking-progress">
                        <div className="progress-bar">
                          <div 
                            className="progress-fill" 
                            style={{ 
                              width: `${occupancyRate}%`,
                              backgroundColor: occupancyRate > 80 ? '#ef4444' : '#10b981'
                            }}
                          ></div>
                        </div>
                        <span className="progress-label">{occupancyRate}% occupied</span>
                      </div>

                      <div className="parking-footer">
                        <small>Created: {new Date(parking.createdAt).toLocaleDateString()}</small>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create Parking Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={() => setShowModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Create New Parking</h2>
              <button className="modal-close" onClick={() => setShowModal(false)}>
                ×
              </button>
            </div>

            <form onSubmit={handleCreateParking} className="modal-form">
              <div className="form-group">
                <label>Parking Name</label>
                <input
                  type="text"
                  value={parkingName}
                  onChange={(e) => setParkingName(e.target.value)}
                  placeholder="e.g. Parking A, Tower 1, Building B"
                  required
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label>Total Parking Spots</label>
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={totalSpots}
                  onChange={(e) => setTotalSpots(Number(e.target.value))}
                  required
                />
                <small>Number of parking spots available in this location</small>
              </div>

              <div className="modal-actions">
                <button 
                  type="button" 
                  className="btn-cancel"
                  onClick={() => setShowModal(false)}
                  disabled={loading}
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  className="btn-submit"
                  disabled={loading}
                >
                  {loading ? 'Creating...' : 'Create Parking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Time Modal */}
      {showAddTimeModal && selectedReservation && (
        <div className="modal-overlay" onClick={() => setShowAddTimeModal(false)}>
          <div className="modal-content modal-small" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Add Time</h2>
              <button className="modal-close" onClick={() => setShowAddTimeModal(false)}>
                ×
              </button>
            </div>

            <div className="modal-body">
              <div className="selected-car-info">
                <div className="car-plate">{selectedReservation.guestPlate}</div>
                <div className="car-details">
                  <div>Current end: {new Date(selectedReservation.endTime).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}</div>
                  <div>Time left: {getTimeRemaining(selectedReservation.endTime)}</div>
                </div>
              </div>

              <form onSubmit={handleAddTime} className="modal-form">
                <div className="form-group">
                  <label>Additional Hours</label>
                  <input
                    type="number"
                    min="0.5"
                    max="24"
                    step="0.5"
                    value={additionalHours}
                    onChange={(e) => setAdditionalHours(Number(e.target.value))}
                    required
                    autoFocus
                  />
                  <small>How many hours to add to this reservation</small>
                </div>

                <div className="new-end-time">
                  New end time: {new Date(new Date(selectedReservation.endTime).getTime() + additionalHours * 3600000).toLocaleString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </div>

                <div className="modal-actions">
                  <button 
                    type="button" 
                    className="btn-cancel"
                    onClick={() => setShowAddTimeModal(false)}
                    disabled={loading}
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    className="btn-submit"
                    disabled={loading}
                  >
                    {loading ? 'Adding...' : `Add ${additionalHours}h`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Resident Modal (Add/Edit) */}
      {showResidentModal && (
        <div className="modal-overlay" onClick={handleCloseResidentModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{editingResident ? 'Edit Resident' : 'Add New Resident'}</h2>
              <button className="modal-close" onClick={handleCloseResidentModal}>
                ×
              </button>
            </div>

            <form onSubmit={handleSaveResident} className="modal-form">
              <div className="form-group">
                <label>Email Address *</label>
                <input
                  type="email"
                  value={residentForm.email}
                  readOnly={!!editingResident}
                  onChange={(e) => setResidentForm({...residentForm, email: e.target.value})}
                  placeholder="resident@example.com"
                  required
                  autoFocus
                />
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Resident Name</label>
                  <input
                    type="text"
                    value={residentForm.name}
                    onChange={(e) => setResidentForm({...residentForm, name: e.target.value})}
                    placeholder="John Doe"
                  />
                </div>

                <div className="form-group">
                  <label>Phone Number</label>
                  <input
                    type="tel"
                    value={residentForm.phone}
                    onChange={(e) => setResidentForm({...residentForm, phone: e.target.value})}
                    placeholder="+1234567890"
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Building *</label>
                  <input
                    type="text"
                    value={residentForm.building}
                    onChange={(e) => setResidentForm({...residentForm, building: e.target.value})}
                    placeholder="Building A"
                    required
                  />
                </div>

                <div className="form-group">
                  <label>Floor *</label>
                  <input
                    type="text"
                    value={residentForm.floor}
                    onChange={(e) => setResidentForm({...residentForm, floor: e.target.value})}
                    placeholder="5"
                    required
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Unit Number *</label>
                  <input
                    type="text"
                    value={residentForm.unitNumber}
                    onChange={(e) => setResidentForm({...residentForm, unitNumber: e.target.value})}
                    placeholder="502"
                    required
                  />
                </div>

                <div className="form-group">
                  <label>License Plate *</label>
                  <input
                    type="text"
                    value={residentForm.plate}
                    onChange={(e) => setResidentForm({...residentForm, plate: e.target.value.toUpperCase()})}
                    placeholder="ABC-1234"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Resident Code</label>
                <input
                  type="text"
                  value={editingResident ? residentForm.householdId : "Generated automatically after saving"}
                  readOnly
                />
                <small>Generated by the server. Residents in the same building and unit share one code.</small>
              </div>

              <div className="modal-actions">
                <button 
                  type="button" 
                  className="btn-cancel"
                  onClick={handleCloseResidentModal}
                  disabled={loading}
                >
                  Cancel
                </button>
                <button 
                  type="submit" 
                  className="btn-submit"
                  disabled={loading}
                >
                  {loading ? 'Saving...' : editingResident ? 'Update Resident' : 'Create Resident'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Info Modal - Reservation Details */}
      {showInfoModal && infoReservation && (
        <div className="modal-overlay" onClick={() => setShowInfoModal(false)}>
          <div className="modal-content modal-info" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '700px' }}>
            <div className="modal-header">
              <h2>📋 Reservation Details</h2>
              <button className="modal-close" onClick={() => setShowInfoModal(false)}>
                ×
              </button>
            </div>

            <div className="info-modal-body">
              {/* Guest Information */}
              <div className="info-section">
                <h3 className="info-section-title">🚗 Guest Information</h3>
                <div className="info-grid">
                  <div className="info-item">
                    <span className="info-label">Email:</span>
                    <span className="info-value">{infoReservation.guestEmail}</span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Mobile:</span>
                    <span className="info-value">{infoReservation.guestMobile}</span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Plate Number:</span>
                    <span className="info-value" style={{ fontWeight: 'bold', fontSize: '18px' }}>{infoReservation.guestPlate}</span>
                  </div>
                </div>
              </div>

              {/* Resident (Host) Information */}
              <div className="info-section">
                <h3 className="info-section-title">🏠 Host (Resident) Information</h3>
                {(() => {
                  const resident = residents.find(r => r.id === infoReservation.residentId);
                  if (resident) {
                    return (
                      <div className="info-grid">
                        <div className="info-item">
                          <span className="info-label">Name:</span>
                          <span className="info-value">{resident.name || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Email:</span>
                          <span className="info-value">{resident.email}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Phone:</span>
                          <span className="info-value">{resident.phone || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Building:</span>
                          <span className="info-value">{resident.building || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Floor:</span>
                          <span className="info-value">{resident.floor || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Unit Number:</span>
                          <span className="info-value">{resident.unitNumber || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Resident Plate:</span>
                          <span className="info-value">{resident.plate || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Resident Code:</span>
                          <span className="info-value" style={{ fontWeight: 'bold', color: '#3b82f6' }}>{resident.householdId}</span>
                        </div>
                        {resident.householdId && (
                          <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                            <span className="info-label">Household ID:</span>
                            <span className="info-value" style={{ fontSize: '12px', color: '#6b7280' }}>{resident.householdId}</span>
                          </div>
                        )}
                      </div>
                    );
                  } else {
                    return (
                      <div className="info-grid">
                        <div className="info-item">
                          <span className="info-label">Resident Code:</span>
                          <span className="info-value">{infoReservation.householdId}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Floor:</span>
                          <span className="info-value">{infoReservation.residentFloor || '-'}</span>
                        </div>
                        <div className="info-item">
                          <span className="info-label">Plate:</span>
                          <span className="info-value">{infoReservation.residentPlate || '-'}</span>
                        </div>
                      </div>
                    );
                  }
                })()}
              </div>

              {/* Reservation Timing */}
              <div className="info-section">
                <h3 className="info-section-title">⏰ Reservation Timing</h3>
                <div className="info-grid">
                  <div className="info-item">
                    <span className="info-label">Start Time:</span>
                    <span className="info-value">
                      {new Date(infoReservation.startTime).toLocaleString('en-US', {
                        weekday: 'short',
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">End Time:</span>
                    <span className="info-value">
                      {new Date(infoReservation.endTime).toLocaleString('en-US', {
                        weekday: 'short',
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Duration:</span>
                    <span className="info-value">
                      {Math.round((new Date(infoReservation.endTime).getTime() - new Date(infoReservation.startTime).getTime()) / (1000 * 60 * 60))} hours
                    </span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Created At:</span>
                    <span className="info-value">
                      {new Date(infoReservation.createdAt).toLocaleString('en-US', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Time Remaining:</span>
                    <span className="info-value" style={{ fontWeight: 'bold', color: new Date(infoReservation.endTime) < new Date() ? '#ef4444' : '#10b981' }}>
                      {(() => {
                        const remaining = new Date(infoReservation.endTime).getTime() - new Date().getTime();
                        if (remaining <= 0) return 'Expired';
                        const hours = Math.floor(remaining / 3600000);
                        const minutes = Math.floor((remaining % 3600000) / 60000);
                        return `${hours}h ${minutes}m`;
                      })()}
                    </span>
                  </div>
                </div>
              </div>

              {/* System Information */}
              <div className="info-section">
                <h3 className="info-section-title">🔧 System Information</h3>
                <div className="info-grid">
                  <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                    <span className="info-label">Reservation ID:</span>
                    <span className="info-value" style={{ fontSize: '12px', fontFamily: 'monospace', color: '#6b7280' }}>{infoReservation.id}</span>
                  </div>
                  <div className="info-item" style={{ gridColumn: '1 / -1' }}>
                    <span className="info-label">Resident ID:</span>
                    <span className="info-value" style={{ fontSize: '12px', fontFamily: 'monospace', color: '#6b7280' }}>{infoReservation.residentId}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button 
                type="button" 
                className="btn-cancel"
                onClick={() => setShowInfoModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
