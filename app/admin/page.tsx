'use client';
import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';

// 引入 UI 元件
import { AdminHeader } from '@/components/admin/AdminHeader';
import { StoreForm } from '@/components/admin/StoreForm';
import { StoreCard } from '@/components/admin/StoreCard';
import { EditMenuModal } from '@/components/admin/EditMenuModal';
import { LoginPage } from '@/components/admin/LoginPage';

// 型別定義
type Store = { id: number; name: string; image_url: string | null; phone: string | null; category?: string; };
type Product = { id: number; store_id: number; name: string; price: number; description: string | null; };

export default function AdminPage() {
  const [session, setSession] = useState<any>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'lunch' | 'beverage'>('lunch');
  const [storeSearchKeyword, setStoreSearchKeyword] = useState('');
  
  // 新增店家相關
  const [newStoreName, setNewStoreName] = useState('');
  const [newStorePhone, setNewStorePhone] = useState(''); 
  const [newStoreCategory, setNewStoreCategory] = useState('lunch');
  const [newStoreImage, setNewStoreImage] = useState(''); 
  const [uploading, setUploading] = useState(false);
  
  // 編輯菜單相關
  const [editingStore, setEditingStore] = useState<Store | null>(null);
  const [menuItems, setMenuItems] = useState<Product[]>([]);
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemDescription, setNewItemDescription] = useState(''); 
  const [newItemOptions, setNewItemOptions] = useState('');

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthChecking(false);
      if (session) {
        fetchStores();
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) {
        fetchStores();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setSession(null);
  };

  const fetchStores = async () => {
    setLoading(true);
    const { data } = await supabase.from('stores').select('*').order('id', { ascending: true });
    if (data) setStores(data);
    setLoading(false);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; 
    if (!file) return;

    setUploading(true);

    // 連續上傳清理：在未儲存店家前若重新選取圖片，先將前一張暫存圖片自 Storage 移除
    if (newStoreImage) {
      const pendingFileName = newStoreImage.split('/').pop();
      if (pendingFileName) {
        await supabase.storage.from('stores_picture').remove([pendingFileName]);
      }
    }

    const fileExt = file.name.split('.').pop();
    const fileName = `${Date.now()}.${fileExt}`;
    const filePath = `${fileName}`;

    const { error: uploadError } = await supabase.storage.from('stores_picture').upload(filePath, file);

    if (uploadError) {
      alert('圖片上傳失敗: ' + uploadError.message);
      setUploading(false);
      return;
    }
    const { data } = supabase.storage.from('stores_picture').getPublicUrl(filePath);
    setNewStoreImage(data.publicUrl);
    setUploading(false);
  };

  const handleAddStore = async () => {
    if (!newStoreName.trim()) return alert('請輸入店名');
    const { data: existingStore } = await supabase.from('stores').select('*').eq('name', newStoreName.trim()).single();
    const finalPhone = newStorePhone.trim() !== '' ? newStorePhone : (existingStore ? existingStore.phone : null);
    const finalImageUrl = newStoreImage !== '' ? newStoreImage : (existingStore ? existingStore.image_url : null);

    // ==========================================
    // ★ 新增：檢查是否需要刪除舊照片
    // 如果是更新已存在的店家，且這次有上傳新照片，並且新舊網址不一樣
    if (existingStore && existingStore.image_url && newStoreImage !== '' && existingStore.image_url !== newStoreImage) {
      const oldFileName = existingStore.image_url.split('/').pop();
      if (oldFileName) {
        // 從 Supabase Storage 中刪除舊照片檔案
        await supabase.storage.from('stores_picture').remove([oldFileName]);
      }
    }
    // ==========================================

    const { error } = await supabase.from('stores').upsert([{ 
      name: newStoreName.trim(), image_url: finalImageUrl, phone: finalPhone, category: newStoreCategory // ★ 新增這行寫入資料庫
    }], { onConflict: 'name' });

    if (!error) {
      alert('✅ 儲存成功');
      setNewStoreName(''); setNewStoreImage(''); setNewStorePhone('');
      fetchStores();
    } else {
      alert('❌ 儲存失敗: ' + error.message);
    }
  };

  const handleDeleteStore = async (id: number, name: string, imageUrl: string | null) => {
    try {
      const { data: existingGroups, error: checkError } = await supabase
        .from('daily_groups')
        .select('id')
        .eq('store_id', id);

      if (checkError) throw checkError;

      if (existingGroups && existingGroups.length > 0) {
        return alert(`❌ 無法刪除！\n「${name}」目前還有前台未關閉的團購（包含已結單但尚未請款清除的團）。\n請確認大家已請款完畢，並至前台「手動關閉」該店家的所有團購後，再嘗試刪除。`);
      }
    } catch (e: any) {
      return alert('檢查店家狀態時發生錯誤：' + e.message);
    }

    if (!window.confirm(`⚠️ 警告：確定要徹底刪除「${name}」嗎？\n\n這將會連帶刪除該店家的「所有菜單」，且無法復原！`)) return;
    
    try {
      await supabase.from('products').delete().eq('store_id', id);
      
      if (imageUrl) {
        const fileName = imageUrl.split('/').pop();
        if (fileName) await supabase.storage.from('stores_picture').remove([fileName]);
      }
      await supabase.from('stores').delete().eq('id', id);
      fetchStores();
      
    } catch (e) { 
      alert('刪除失敗，請稍後再試。'); 
    }
  };

  const openEditModal = async (store: Store) => {
    setEditingStore(store);
    fetchMenu(store.id);
  };

  const fetchMenu = async (storeId: number) => {
    const { data } = await supabase.from('products').select('*').eq('store_id', storeId).order('id', { ascending: true });
    if (data) setMenuItems(data);
  };

  const handleAddSingleItem = async () => {
    if (!newItemName || !newItemPrice || !editingStore) return;
    const { error } = await supabase.from('products').insert([{ 
      store_id: editingStore.id, 
      name: newItemName, 
      price: parseFloat(newItemPrice),
      description: newItemDescription.trim() || null,
      options: newItemOptions.trim() || null
    }]);
    
    if (!error) {
      setNewItemName(''); 
      setNewItemPrice(''); 
      setNewItemDescription(''); 
      setNewItemOptions('');
      fetchMenu(editingStore.id);
    }
  };

  const handleUpdateItem = async (id: number, field: 'price' | 'description' | 'options', value: string | number) => {
    if (!editingStore) return;
    
    if (field === 'price' && isNaN(Number(value))) return;

    const { error } = await supabase
      .from('products')
      .update({ [field]: value })
      .eq('id', id);

    if (!error) {
      fetchMenu(editingStore.id);
    } else {
      alert('更新失敗: ' + error.message);
    }
  };

  const handleDeleteItem = async (itemId: number) => {
    if (!editingStore) return;
    const { error } = await supabase.from('products').delete().eq('id', itemId);
    if (!error) fetchMenu(editingStore.id);
  };
  const handleClearMenu = async () => {
    if (!editingStore) return;
    
    // 加上雙重確認防呆，避免誤按
    if (!window.confirm(`⚠️ 確定要清空「${editingStore.name}」的所有菜單嗎？\n此動作無法復原！`)) return;

    const { error } = await supabase
      .from('products')
      .delete()
      .eq('store_id', editingStore.id);

    if (!error) {
      fetchMenu(editingStore.id);
      alert('✅ 菜單已全數清空！');
    } else {
      alert('清空失敗: ' + error.message);
    }
  };

  const handleExcelUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingStore) return;
    const reader = new FileReader();
    
    reader.onload = async (evt) => {
      const XLSX = await import('xlsx');
      const bstr = evt.target?.result;
      const wb = XLSX.read(bstr, { type: 'binary' });
      const rawData: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
      const productsToUpsert: any[] = [];
      
      rawData.forEach((row) => {
        if (row[0] && row[1]) {
          productsToUpsert.push({ 
            store_id: editingStore.id, 
            name: row[0], 
            price: parseFloat(row[1]),
            description: row[2] ? String(row[2]) : null,
            options: row[3] ? String(row[3]) : null
          });
        }
      });

      const { error } = await supabase.from('products').upsert(productsToUpsert, { onConflict: 'store_id, name' });
      
      if (error) {
        alert('匯入失敗:' + error.message);
      } else { 
        // ★ 關鍵修正：加上 await 等待最新菜單抓取完畢，再跳出成功訊息
        await fetchMenu(editingStore.id); 
        alert('✅ 匯入成功！畫面已更新為最新菜單。'); 
      }
    };
    reader.readAsBinaryString(file);
  };

  const filteredStores = stores.filter(store => {
    if (storeSearchKeyword.trim() !== '') {
      return store.name.toLowerCase().includes(storeSearchKeyword.trim().toLowerCase());
    }
    return activeTab === 'beverage' ? store.category === 'beverage' : store.category !== 'beverage';
  });

  if (authChecking) return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-400 font-bold">系統驗證中...</div>;
  if (!session) return <LoginPage />;

  return (
    <div className="min-h-screen bg-slate-50 p-8 text-slate-900 font-sans">
      <div className="max-w-5xl mx-auto">
        <AdminHeader onLogout={handleLogout} />

        <StoreForm 
          name={newStoreName}
          phone={newStorePhone}
          category={newStoreCategory} // ★ 新增
          uploading={uploading}
          imagePreview={newStoreImage}
          onNameChange={setNewStoreName}
          onPhoneChange={setNewStorePhone}
          onCategoryChange={setNewStoreCategory} // ★ 新增
          onImageUpload={handleImageUpload}
          onSubmit={handleAddStore}
        />

        {/* 搜尋店家輸入框 */}
        <div className="flex justify-center mb-6">
          <div className="relative w-full max-w-md">
            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
              <span className="text-slate-400 text-lg">🔍</span>
            </div>
            <input
              type="text"
              placeholder="搜尋店家名稱..."
              value={storeSearchKeyword}
              onChange={(e) => setStoreSearchKeyword(e.target.value)}
              className="w-full pl-12 pr-10 py-3 bg-white border-2 border-slate-200 rounded-xl focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition-all text-slate-700 font-bold shadow-sm"
            />
            {storeSearchKeyword && (
              <button
                onClick={() => setStoreSearchKeyword('')}
                className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-400 hover:text-slate-600 transition"
                title="清除搜尋"
              >
                ✖
              </button>
            )}
          </div>
        </div>

        {/* 沒有搜尋文字時，顯示分類切換分頁 (Tabs) */}
        {!storeSearchKeyword && (
          <div className="flex justify-center mb-8">
            <div className="bg-slate-200/80 p-1.5 rounded-2xl inline-flex shadow-inner">
              <button
                onClick={() => setActiveTab('lunch')}
                className={`flex items-center gap-2 px-8 py-3 rounded-xl font-bold transition-all ${
                  activeTab === 'lunch'
                    ? 'bg-white text-indigo-600 shadow-md scale-105'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-300/50'
                }`}
              >
                <span className="text-xl">🍱</span> 午餐便當
              </button>
              <button
                onClick={() => setActiveTab('beverage')}
                className={`flex items-center gap-2 px-8 py-3 rounded-xl font-bold transition-all ${
                  activeTab === 'beverage'
                    ? 'bg-white text-indigo-600 shadow-md scale-105'
                    : 'text-slate-500 hover:text-slate-700 hover:bg-slate-300/50'
                }`}
              >
                <span className="text-xl">🥤</span> 飲料下午茶
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredStores.length > 0 ? (
            filteredStores.map(store => (
              <StoreCard 
                key={store.id}
                name={store.name}
                phone={store.phone}
                imageUrl={store.image_url}
                category={store.category} // ★ 新增這行把資料傳進去
                onEdit={() => openEditModal(store)}
                onDelete={() => handleDeleteStore(store.id, store.name, store.image_url)}
              />
            ))
          ) : (
            <div className="col-span-full py-12 text-center text-slate-400 font-bold">
              {storeSearchKeyword ? `找不到符合「${storeSearchKeyword}」的店家喔！` : '目前這個分類還沒有店家喔！'}
            </div>
          )}
        </div>
      </div>

      {editingStore && (
        <EditMenuModal 
          storeId={editingStore.id}
          storeName={editingStore.name}
          menuItems={menuItems}
          newItemName={newItemName}
          newItemPrice={newItemPrice}
          newItemDescription={newItemDescription} 
          newItemOptions={newItemOptions}
          onClose={() => setEditingStore(null)}
          onExcelUpload={handleExcelUpload}
          onNameChange={setNewItemName}
          onPriceChange={setNewItemPrice}
          onDescriptionChange={setNewItemDescription} 
          onOptionsChange={setNewItemOptions}
          onAddItem={handleAddSingleItem}
          onDeleteItem={handleDeleteItem}
          onUpdateItem={handleUpdateItem} 
          onClearMenu={handleClearMenu}
          onRefresh={() => fetchMenu(editingStore.id)} // ★ 補上這行，AI 存完後就會呼叫 fetchMenu 更新列表
        />
      )}
    </div>
  );
}