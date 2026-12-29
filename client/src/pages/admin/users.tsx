import "@/components/admin/user-directory.css";
import { DirectoryViews, DirectorySummary, useDirectoryView } from '@/components/admin/directory-views';
import type { SubscriptionStatus } from '@/components/admin/subscription-truth-presentation';
import { UserDetails } from '@/components/admin/user-details';
import type { Editor } from '@/components/admin/user-access';
import { ShieldCheck, ShieldAlert, ChevronRight } from 'lucide-react';
import { avatarUrl } from "@/lib/collectorAvatars";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Edit, Trash2, UserPlus, Shield, User, ArrowUp, ArrowDown, ArrowUpDown, Image as ImageIcon } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ComplimentaryAccessSection } from "@/components/admin/complimentary-access-section";

type SortField = 'lastLogin' | 'plan' | 'createdAt' | 'cardsInCollection' | 'collectorLevel' | null;
type SortDirection = 'asc' | 'desc';

const LIFECYCLE_STAGES = [
  "Signed Up", "Onboarding Complete", "Empty Vault", "Collector Started",
  "Returning Collector", "Engaged Collector", "Power Collector",
  "Super Hero", "Cancelled", "Dormant",
];

const STAGE_BADGE: Record<string, string> = {
  "Signed Up": "bg-gray-100 text-gray-700 border-gray-300",
  "Onboarding Complete": "bg-blue-100 text-blue-800 border-blue-300",
  "Empty Vault": "bg-yellow-100 text-yellow-800 border-yellow-300",
  "Collector Started": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "Returning Collector": "bg-emerald-100 text-emerald-800 border-emerald-300",
  "Engaged Collector": "bg-green-100 text-green-800 border-green-300",
  "Power Collector": "bg-purple-100 text-purple-800 border-purple-300",
  "Super Hero": "bg-green-600 text-white border-green-600",
  "Cancelled": "bg-red-100 text-red-800 border-red-300",
  "Dormant": "bg-gray-200 text-gray-600 border-gray-300",
};

export interface AdminUser {
  trustedUploader:boolean;
  restricted:boolean;
  photoHistory:boolean;
  displayName?:string;
  hasStripe:boolean;
  billing?:{provider:string;status:SubscriptionStatus;interval?:string;reason:string;changedAt?:string;pendingAnnual?:number;recoveryEndsAt?:string};
  marketingOptIn:boolean;
  pushEnabled:boolean;
  profileVisibility:string;
  loginStreak:number;
  nativeMobileLogins:number;
  heardAbout?:string;
  upgradedAt?:string;
  id: number;
  username: string;
  email: string;
  photoURL?: string | null;
  collectorAvatarKey?: string | null;
  isAdmin: boolean;
  imageAdmin: boolean;
  plan: string;
  complimentaryAccessGrantedAt?: string | null;
  onboardingComplete: boolean;
  createdAt: string;
  lastLogin?: string;
  cardsInCollection?: number;
  totalXp?: number;
  collectorLevel?: number;
  lifecycleStage?: string | null;
  pcBinderCount?: number;
  wishlistCount?: number;
  imagesUploaded?: number;
  sharedBinders?: number;
  platforms?: string[];
  totalLogins?: number;
}

type User = AdminUser;
export default function AdminUsers() {
  const directory=useDirectoryView();
  const [detailId,setDetailId]=useState<number|null>(()=>Number(new URLSearchParams(window.location.search).get('user')) || null);
  const [limit,setLimit]=useState(100);
  const [access,setAccess]=useState('all');
  const editors=useQuery<Editor[]>({
    queryKey:['/api/admin/image-admins'], staleTime:0,
    queryFn:async()=> (await apiRequest('GET','/api/admin/image-admins')).json(),
  });
  const editorMap = new Map(editors.data?.map(e=>[e.id,e]));
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>('lastLogin');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [levelFilter, setLevelFilter] = useState<string>('all');
  const [stageFilter, setStageFilter] = useState<string>('all');
  
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: users = [], isLoading, isError, refetch } = useQuery<User[]>({
    queryKey: ['/api/admin/users'], staleTime:0,
    queryFn: async () => {
      return apiRequest('GET', '/api/admin/users').then(res => res.json());
    }
  });

  const createUserMutation = useMutation({
    mutationFn: async (userData: { username: string; email: string; password: string; isAdmin: boolean; plan: string }) => {
      return apiRequest('POST', '/api/admin/users', userData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/users'] });
      toast({ title: "User created successfully" });
      setIsCreateOpen(false);
    },
    onError: () => {
      toast({ title: "Failed to create user", variant: "destructive" });
    }
  });

  const updateUserMutation = useMutation({
    mutationFn: async ({ id, ...userData }: { id: number; username: string; email: string; isAdmin: boolean; plan: string }) => {
      return apiRequest('PATCH', `/api/admin/users/${id}`, userData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/users'] });
      toast({ title: "User updated successfully" });
      setIsEditOpen(false);
      setSelectedUser(null);
    },
    onError: () => {
      toast({ title: "Failed to update user", variant: "destructive" });
    }
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: number) => {
      const response = await apiRequest('DELETE', `/api/admin/users/${id}`);
      return response.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/users'] });
      if (data?.status === "pending") {
        toast({
          title: "Account deletion is pending",
          description: "The account has not been reported as fully deleted yet. It will retry automatically.",
          variant: "destructive",
        });
        return;
      }
      const warnings = data?.notifications?.warnings;
      toast({
        title: "User and account data deleted",
        description: Array.isArray(warnings) && warnings.length > 0
          ? warnings.join(" ")
          : "Confirmation emails were sent to the user and admin.",
        variant: Array.isArray(warnings) && warnings.length > 0 ? "destructive" : "default",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to delete user",
        description: error?.message || "No account data was reported as deleted.",
        variant: "destructive",
      });
    }
  });

  const handleDeleteUser = (user: User) => {
    if (confirm(`Are you sure you want to delete user "${user.username}"? This action cannot be undone.`)) {
      deleteUserMutation.mutate(user.id);
    }
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const getSortIcon = (field: SortField) => {
    if (directory.view==='followed') return null;
    if (sortField !== field) {
      return <ArrowUpDown className="w-4 h-4 ml-1 opacity-50" />;
    }
    return sortDirection === 'asc' 
      ? <ArrowUp className="w-4 h-4 ml-1" />
      : <ArrowDown className="w-4 h-4 ml-1" />;
  };

  const matchesLevelFilter = (user: User) => {
    if (levelFilter === 'all') return true;
    const lvl = user.collectorLevel || 1;
    if (levelFilter === '1-4') return lvl >= 1 && lvl <= 4;
    if (levelFilter === '5-9') return lvl >= 5 && lvl <= 9;
    if (levelFilter === '10-19') return lvl >= 10 && lvl <= 19;
    if (levelFilter === '20+') return lvl >= 20;
    return true;
  };

  const detail=users.find(u=>u.id===detailId);
  const matchesAccess = (u:User) => {
    switch(access){
      case 'admin':return u.isAdmin;
      case 'editor':return u.imageAdmin;
      case 'former':return editorMap.has(u.id)&&!u.imageAdmin&&!u.isAdmin;
      case 'trusted':return u.trustedUploader;
      case 'restricted':return u.restricted;
      case 'history':return u.photoHistory;
      case 'comp':return !!u.complimentaryAccessGrantedAt || u.billing?.status==='complimentary';
      case 'stripe':case 'apple':return u.billing?.provider===access;
      case 'annual':case 'monthly':return u.billing?.interval===access;
      case 'payment_declined':case 'cancellation_scheduled':case 'paying':return u.billing?.status===access;
      default:return true;
    }
  };
  const term=searchQuery.toLowerCase().trim();
  const filteredUsers = users
    .filter((user: User) =>
      directory.matches(user) &&
      (!term || [user.username,user.email,user.displayName,String(user.id),user.billing?.provider,user.billing?.interval,user.billing?.reason]
        .some(value=>value?.toLowerCase().includes(term))) &&
      matchesLevelFilter(user) && matchesAccess(user) &&
      (stageFilter === 'all' || user.lifecycleStage === stageFilter)
    )
    .sort((a: User, b: User) => {
      if (directory.view==='followed') return directory.ranks.get(a.id)!.rank-directory.ranks.get(b.id)!.rank;
      if (!sortField) return 0;
      
      let aValue: any;
      let bValue: any;
      
      if (sortField === 'lastLogin') {
        aValue = a.lastLogin ? new Date(a.lastLogin).getTime() : 0;
        bValue = b.lastLogin ? new Date(b.lastLogin).getTime() : 0;
      } else if (sortField === 'plan') {
        aValue = a.plan;
        bValue = b.plan;
      } else if (sortField === 'createdAt') {
        aValue = new Date(a.createdAt).getTime();
        bValue = new Date(b.createdAt).getTime();
      } else if (sortField === 'cardsInCollection') {
        aValue = a.cardsInCollection || 0;
        bValue = b.cardsInCollection || 0;
      } else if (sortField === 'collectorLevel') {
        aValue = a.collectorLevel || 0;
        bValue = b.collectorLevel || 0;
      }
      
      if (aValue===bValue) return a.id-b.id;
      if (sortDirection === 'asc') {
        return aValue > bValue ? 1 : -1;
      } else {
        return aValue < bValue ? 1 : -1;
      }
    });

  return (
    <div className="p-3 sm:p-6 space-y-5 min-w-0 text-gray-900">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bebas tracking-wide text-gray-900">Manage Users</h1>
          <p className="text-gray-600">Select a user to view account details, payments and image permissions.</p>
        </div>
        
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button className="bg-marvel-red hover:bg-red-700">
              <UserPlus className="w-4 h-4 mr-2" />
              Add User
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create New User</DialogTitle>
            </DialogHeader>
            <CreateUserForm onSubmit={createUserMutation.mutate} isLoading={createUserMutation.isPending} />
          </DialogContent>
        </Dialog>
      </div>

      <DirectoryViews directory={directory} reset={()=>{
        setAccess('all');setStageFilter('all');setLevelFilter('all');setSearchQuery('');setLimit(100);
      }}/>
      {directory.ready && <>
      {/* Search and Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="w-full lg:flex-1 lg:min-w-64">
          <Input
            placeholder="Search name, email, ID or billing reason"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-white"
          />
        </div>
        <div className="flex flex-wrap w-full lg:w-auto gap-3">
        <Select value={access} onValueChange={setAccess}>
          <SelectTrigger aria-label="Filter by access" className="w-full sm:w-52 bg-white"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All access</SelectItem>
            <SelectItem value="trusted">Trusted uploaders</SelectItem>
            <SelectItem value="restricted">Restricted uploads</SelectItem>
            <SelectItem value="history">Upload trust history</SelectItem>
            <SelectItem value="editor">Image Admins</SelectItem>
            <SelectItem value="former">Former image editors</SelectItem>
            <SelectItem value="admin">Full admins</SelectItem>
            <SelectItem value="comp">Complimentary</SelectItem>
            <SelectItem value="stripe">Stripe</SelectItem>
            <SelectItem value="apple">Apple</SelectItem>
            <SelectItem value="annual">Annual</SelectItem>
            <SelectItem value="monthly">Monthly</SelectItem>
            <SelectItem value="paying">Paying (renewing)</SelectItem>
            <SelectItem value="cancellation_scheduled">Ending at renewal</SelectItem>
            <SelectItem value="payment_declined">Payment recovery</SelectItem>
          </SelectContent>
        </Select>
        <Select value={levelFilter} onValueChange={setLevelFilter}>
          <SelectTrigger className="w-full sm:w-44 bg-white">
            <SelectValue placeholder="Collector Level" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Levels</SelectItem>
            <SelectItem value="1-4">Level 1–4</SelectItem>
            <SelectItem value="5-9">Level 5–9</SelectItem>
            <SelectItem value="10-19">Level 10–19</SelectItem>
            <SelectItem value="20+">Level 20+</SelectItem>
          </SelectContent>
        </Select>
        <Select value={stageFilter} onValueChange={setStageFilter}>
          <SelectTrigger className="w-full sm:w-52 bg-white">
            <SelectValue placeholder="Lifecycle Stage" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Stages</SelectItem>
            {LIFECYCLE_STAGES.map(s => (
              <SelectItem key={s} value={s}>{s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        </div>
      </div>

      {editors.isError && <button className="text-red-700 underline" onClick={()=>void editors.refetch()}>Editor history unavailable. Retry</button>}
      <div className="flex flex-wrap gap-4 text-xs text-gray-600">
        <strong>{filteredUsers.length.toLocaleString()} {filteredUsers.length===1?"user":"users"}</strong>
        <span className="inline-flex gap-1 items-center"><ShieldCheck size={16} className="text-emerald-700"/>Trusted uploader</span>
        <span className="inline-flex gap-1 items-center"><ShieldAlert size={16} className="text-amber-700"/>Restricted uploads</span>
      </div>
      {/* Users Table */}
      <div className="user-directory bg-white rounded-lg border border-gray-200 overflow-hidden">
        {directory.view!=='followed' && <div className="directory-sort gap-2 flex-wrap items-center bg-gray-50 p-3 text-sm border-b">
          <label htmlFor="user-sort">Sort by</label>
          <select id="user-sort" className="p-1.5 border bg-white rounded-md" value={sortField||'lastLogin'} onChange={e=>handleSort(e.target.value as SortField)}>
            <option value="lastLogin">Last login</option><option value="createdAt">Joined</option>
            <option value="cardsInCollection">Cards</option><option value="collectorLevel">Level</option><option value="plan">Plan</option>
          </select>
          <button type="button" className="inline-flex items-center p-1.5" onClick={()=>handleSort(sortField)}>{sortDirection==='desc'?'Descending':'Ascending'}{getSortIcon(sortField)}</button>
        </div>}
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">User</th>
                <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Role</th>
                <th 
                  className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none"
                  onClick={() => directory.view!=='followed' && handleSort('plan')}
                >
                  <div className="flex items-center">
                    Plan
                    {getSortIcon('plan')}
                  </div>
                </th>
                <th 
                  className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none"
                  onClick={() => directory.view!=='followed' && handleSort('cardsInCollection')}
                >
                  <div className="flex items-center">
                    Cards
                    {getSortIcon('cardsInCollection')}
                  </div>
                </th>
                <th 
                  className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none"
                  onClick={() => directory.view!=='followed' && handleSort('collectorLevel')}
                >
                  <div className="flex items-center">
                    Level
                    {getSortIcon('collectorLevel')}
                  </div>
                </th>
                <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Stage</th>
                <th 
                  className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none"
                  onClick={() => directory.view!=='followed' && handleSort('createdAt')}
                >
                  <div className="flex items-center">
                    Created
                    {getSortIcon('createdAt')}
                  </div>
                </th>
                <th 
                  className="px-3 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none"
                  onClick={() => directory.view!=='followed' && handleSort('lastLogin')}
                >
                  <div className="flex items-center">
                    Last Login
                    {getSortIcon('lastLogin')}
                  </div>
                </th>
                <th className="px-3 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {isError ? <tr><td colSpan={9} className="text-center p-5"><button className="underline text-red-700" onClick={()=>void refetch()}>Could not load users. Retry</button></td></tr> : isLoading || (access==='former' && editors.isLoading) ? (
                <tr>
                  <td colSpan={9} className="px-3 py-3 text-center text-gray-500">
                    Loading users...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-3 text-center text-gray-500">
                    No users found
                  </td>
                </tr>
              ) : (
                filteredUsers.slice(0,limit).map((user: User) => (
                  <tr key={user.id} className="hover:bg-gray-50 cursor-pointer" onClick={()=>setDetailId(user.id)}>
                    <td className="px-3 py-3 min-w-[15rem] [overflow-wrap:anywhere]">
                      <button aria-label={`View details for ${user.username}`} className="flex items-start text-left group w-full max-w-[min(22rem,72vw)]" onClick={()=>setDetailId(user.id)}>
                        <div className="w-8 h-8 bg-gray-200 rounded-full flex items-center justify-center mr-3 overflow-hidden flex-shrink-0">
                          {(avatarUrl(user.collectorAvatarKey) ?? user.photoURL) ? (
                            <img
                              src={avatarUrl(user.collectorAvatarKey) ?? user.photoURL ?? undefined}
                              alt={user.username}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <User className="w-4 h-4 text-gray-500" />
                          )}
                        </div>
                        <div>
                          <div className="flex flex-wrap gap-1.5 items-center text-sm font-semibold text-gray-900 group-hover:underline">
                            {user.username}
                            {user.trustedUploader && <span title="Trusted uploader"><ShieldCheck aria-label="Trusted uploader" className="w-4 h-4 text-emerald-700"/></span>}
                            {user.restricted && <span title="Restricted uploads"><ShieldAlert aria-label="Restricted uploads" className="w-4 h-4 text-amber-700"/></span>}
                            <ChevronRight className="w-4 h-4 text-gray-400"/>
                          </div>
                          <div className="text-xs text-gray-500">{user.email}</div>
                          <DirectorySummary directory={directory} user={user}/>
                        </div>
                      </button>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {user.isAdmin ? (
                        <Badge className="bg-red-600 text-white border-red-600">
                          <Shield className="w-3 h-3 mr-1" />
                          Admin
                        </Badge>
                      ) : user.imageAdmin ? (
                        <Badge className="bg-blue-100 text-blue-800 border-blue-200">
                          <ImageIcon className="w-3 h-3 mr-1" />
                          Image Admin
                        </Badge>
                      ) : (
                        <Badge className="bg-gray-100 text-gray-800 border-gray-300">User</Badge>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Badge variant="secondary">{user.plan}</Badge>
                      {user.complimentaryAccessGrantedAt && (
                        <Badge className="ml-1 bg-blue-100 text-blue-800 border-blue-300" title="Complimentary access (protected from automatic billing downgrades)">
                          Comp
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-sm">
                      <span className={`font-medium ${(user.cardsInCollection || 0) > 0 ? 'text-green-700' : 'text-gray-400'}`}>
                        {user.cardsInCollection || 0}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-sm">
                      <Badge className="bg-blue-100 text-blue-800 border-blue-300" title={`${user.totalXp ?? 0} XP`}>
                        Lv {user.collectorLevel || 1}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {user.lifecycleStage ? (
                        <Badge className={STAGE_BADGE[user.lifecycleStage] || "bg-gray-100 text-gray-700 border-gray-300"}>
                          {user.lifecycleStage}
                        </Badge>
                      ) : (
                        <span className="text-xs text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-500">
                      {new Date(user.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-sm text-gray-500">
                      {user.lastLogin ? new Date(user.lastLogin).toLocaleDateString() : 'Never'}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-right text-sm font-medium">
                      <div className="flex justify-end gap-2" onClick={e=>e.stopPropagation()}>
                        <Button
                          aria-label={`Edit ${user.username}`}
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedUser(user);
                            setIsEditOpen(true);
                          }}
                        >
                          <Edit className="w-4 h-4" />
                        </Button>
                        <Button
                          aria-label={`Delete ${user.username}`}
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDeleteUser(user)}
                          disabled={deleteUserMutation.isPending}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {filteredUsers.length>limit && <Button variant="outline" onClick={()=>setLimit(n=>n+100)}>Show more ({limit} of {filteredUsers.length})</Button>}
      </>}
      {detailId && !detail && !isLoading && !isError && <p role="status">This account is unavailable.</p>}
      {detail && <UserDetails key={detail.id} user={detail} editor={editorMap.get(detail.id)} onClose={()=>setDetailId(null)}
        onEdit={()=>{setSelectedUser(detail);setDetailId(null);setIsEditOpen(true)}}/>}
      {/* Edit User Dialog */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit User</DialogTitle>
          </DialogHeader>
          {selectedUser && (
            <EditUserForm 
              user={selectedUser} 
              onSubmit={(data) => updateUserMutation.mutate({ id: selectedUser.id, ...data })}
              isLoading={updateUserMutation.isPending}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreateUserForm({ onSubmit, isLoading }: { onSubmit: (data: any) => void; isLoading: boolean }) {
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    isAdmin: false,
    plan: 'free'
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <Label htmlFor="username">Username</Label>
        <Input
          id="username"
          value={formData.username}
          onChange={(e) => setFormData({ ...formData, username: e.target.value })}
          required
          className="bg-white"
        />
      </div>

      <div>
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          value={formData.email}
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          required
          className="bg-white"
        />
      </div>

      <div>
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          value={formData.password}
          onChange={(e) => setFormData({ ...formData, password: e.target.value })}
          required
          className="bg-white"
        />
      </div>

      <div>
        <Label htmlFor="plan">Plan</Label>
        <Select value={formData.plan} onValueChange={(value) => setFormData({ ...formData, plan: value })}>
          <SelectTrigger className="bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="free">Free</SelectItem>
            <SelectItem value="pro">Pro</SelectItem>
            <SelectItem value="premium">Premium</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center space-x-2">
        <Switch
          id="isAdmin"
          checked={formData.isAdmin}
          onCheckedChange={(checked) => setFormData({ ...formData, isAdmin: checked })}
        />
        <Label htmlFor="isAdmin">Admin privileges</Label>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={isLoading} className="bg-marvel-red hover:bg-red-700">
          Create User
        </Button>
      </div>
    </form>
  );
}

function EditUserForm({ user, onSubmit, isLoading }: { user: User; onSubmit: (data: any) => void; isLoading: boolean }) {
  const [formData, setFormData] = useState({
    username: user.username,
    email: user.email,
    isAdmin: user.isAdmin,
    plan: user.plan
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <Label htmlFor="username" className="text-black">Username</Label>
        <Input
          id="username"
          value={formData.username}
          onChange={(e) => setFormData({ ...formData, username: e.target.value })}
          required
          className="bg-white text-black"
        />
      </div>

      <div>
        <Label htmlFor="email" className="text-black">Email</Label>
        <Input
          id="email"
          type="email"
          value={formData.email}
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          required
          className="bg-white text-black"
        />
      </div>

      <div>
        <Label htmlFor="plan" className="text-black">Plan</Label>
        <Select value={formData.plan} onValueChange={(value) => setFormData({ ...formData, plan: value })}>
          <SelectTrigger className="bg-white text-black">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="SIDE_KICK">SIDE KICK</SelectItem>
            <SelectItem value="SUPER_HERO">SUPER HERO</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <ComplimentaryAccessSection
        userId={user.id}
        onChanged={(plan) => setFormData((prev) => ({ ...prev, plan }))}
      />

      <div className="flex items-center space-x-2">
        <Switch
          id="isAdmin"
          checked={formData.isAdmin}
          onCheckedChange={(checked) => setFormData({ ...formData, isAdmin: checked })}
        />
        <Label htmlFor="isAdmin" className="text-black">Admin privileges</Label>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={isLoading} className="bg-marvel-red hover:bg-red-700">
          Update User
        </Button>
      </div>
    </form>
  );
}