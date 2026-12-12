<template>
  <div class="p-2">
    <transition :enter-active-class="animateConfig.searchAnimate.enter" :leave-active-class="animateConfig.searchAnimate.leave">
      <div v-show="showSearch" class="mb-[10px]">
        <el-card shadow="hover">
          <el-form ref="queryFormRef" :model="queryParams" :inline="true" class="query-form">
            <el-form-item :label="$t('file.config.name')" prop="name">
              <el-input v-model="queryParams.name" :placeholder="$t('common.pleaseInput', { label: $t('file.config.name') })" clearable style="width: 240px" @keyup.enter="handleQuery" />
            </el-form-item>
            <el-form-item :label="$t('file.config.purpose')" prop="purpose">
              <el-select v-model="queryParams.purpose" clearable :placeholder="$t('common.pleaseInput', { label: $t('file.config.purpose') })" style="width: 200px" @change="handleQuery">
                <el-option v-for="item in purposeOptions" :key="item.value" :label="item.label" :value="item.value" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('file.config.storage')" prop="storage">
              <el-select v-model="queryParams.storage" :placeholder="$t('common.pleaseInput', { label: $t('file.config.storage') })" style="width: 240px" @change="handleQuery">
                <el-option v-for="item in dicts" :key="item.dictValue" :label="item.dictLabel" :value="item.dictValue" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('common.createTime')">
              <el-date-picker
                v-model="queryParams.createTime"
                value-format="YYYY-MM-DD HH:mm:ss"
                :default-time="[new Date('1 00:00:00'), new Date('1 23:59:59')]"
                type="daterange"
                range-separator="-"
                :start-placeholder="$t('file.config.startTime')"
                :end-placeholder="$t('file.config.endTime')"
              />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="handleQuery">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetQuery">{{ $t('common.reset') }}</el-button>
            </el-form-item>
          </el-form>
        </el-card>
      </div>
    </transition>

    <el-card shadow="hover" class="table-panel">
      <template #header>
        <div class="table-heading file-table-heading">
          <h3>{{ $t('file.config.title') }}</h3>
          <p>{{ $t('file.config.summary', { total }) }}</p>
        </div>
        <el-row :gutter="10" class="mb8 file-table-toolbar">
          <el-col :span="1.5">
            <el-button v-hasPermi="['basics:fileConfig:add']" type="primary" plain icon="Plus" @click="handleAdd">{{ $t('common.add') }}</el-button>
          </el-col>
          <el-col :span="1.5">
            <el-button v-hasPermi="['basics:fileConfig:edit']" type="success" plain icon="Edit" :disabled="single" @click="handleUpdate()">{{ $t('common.edit') }}</el-button>
          </el-col>
          <el-col :span="1.5">
            <el-button v-hasPermi="['basics:fileConfig:remove']" type="danger" plain icon="Delete" :disabled="multiple" @click="handleDelete()">{{ $t('common.delete') }}</el-button>
          </el-col>
          <right-toolbar v-model:show-search="showSearch" @query-table="getList" />
        </el-row>
      </template>

      <el-table
        v-loading="loading"
        class="data-table"
        :data="fileConfigList"
        @selection-change="handleSelectionChange"
      >
        <el-table-column type="selection" width="55" align="center" />
        <el-table-column :label="$t('common.serial')" type="index" width="50" :index="hIndex" />
        <el-table-column :label="$t('file.config.name')" align="center" prop="name" />
        <el-table-column :label="$t('file.config.purpose')" align="center" prop="purpose" width="150">
          <template #default="scope">
            <el-tag :type="scope.row.purpose === 'VAULT_ASSET' ? 'warning' : 'info'" disable-transitions>{{ purposeLabel(scope.row.purpose) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('file.config.storage')" align="center" prop="storage">
          <template #default="scope">
            <el-tag type="primary">{{ storageFormatter(scope.row) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('common.remark')" align="center" prop="remark" />
        <el-table-column :label="$t('file.config.master')" align="center" prop="master">
          <template #default="scope">
            <el-tag round :type="scope.row.master ? 'success' : 'info'" disable-transitions>{{ scope.row.master ? $t('common.yes') : $t('common.no') }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column :label="$t('common.createTime')" align="center" prop="createTime" width="160" />
        <el-table-column :label="$t('common.operate')" align="center" class-name="small-padding fixed-width">
          <template #default="scope">
            <el-tooltip v-if="purposeTargetFor(scope.row as FileConfigVO)" :content="$t('file.config.useFor', { purpose: purposeLabel(purposeTargetFor(scope.row as FileConfigVO)) })" placement="top">
              <el-button
                v-hasPermi="['basics:fileConfig:edit']"
                link
                type="primary"
                icon="Switch"
                :aria-label="$t('file.config.useFor', { purpose: purposeLabel(purposeTargetFor(scope.row as FileConfigVO)) })"
                @click="handleSwitchPurpose(scope.row as FileConfigVO)"
              />
            </el-tooltip>
            <el-tooltip :content="scope.row.master ? $t('file.config.currentMaster') : $t('file.config.setMaster')" placement="top">
              <el-button
                v-hasPermi="['basics:fileConfig:edit']"
                link
                :type="scope.row.master ? 'warning' : 'info'"
                :icon="scope.row.master ? 'StarFilled' : 'Star'"
                :disabled="!!scope.row.master"
                @click="handleMaster(scope.row as FileConfigVO)"
              />
            </el-tooltip>
            <el-tooltip :content="$t('common.edit')" placement="top">
              <el-button v-hasPermi="['basics:fileConfig:edit']" link type="primary" icon="Edit" @click="handleUpdate(scope.row as FileConfigVO)"></el-button>
            </el-tooltip>
            <el-tooltip :content="$t('common.delete')" placement="top">
              <el-button v-hasPermi="['basics:fileConfig:remove']" link type="primary" icon="Delete" @click="handleDelete(scope.row as FileConfigVO)"></el-button>
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>

      <pagination v-show="total > 0" v-model:page="queryParams.pageNum" v-model:limit="queryParams.pageSize" :total="total" @pagination="getList" />
    </el-card>

    <!-- 添加或修改文件配置抽屉 -->
    <FormDrawer
      v-model="dialog.visible"
      :title="dialog.title"
      :eyebrow="$t('file.config.eyebrow')"
      :subtitle="$t('file.config.subtitle')"
      size="680px"
      :submit-text="$t('common.confirm')"
      :hint="$t('file.config.hint')"
      :submitting="buttonLoading"
      @submit="submitForm"
      @closed="cancel"
    >
      <template #hero>
        <div class="file-config-hero">
          <div class="file-config-hero__top">
            <span class="file-config-hero__brand"><img :src="logoUrl" alt="" />{{ $t('file.config.brand') }}</span>
            <span class="file-config-hero__divider">·</span>
            <span class="file-config-hero__action">{{ dialog.title }}</span>
          </div>
          <div class="file-config-hero__profile">
            <div class="file-config-hero__icon">{{ (form.name || $t('file.config.fallbackIcon')).slice(0, 1) }}</div>
            <div>
              <div class="file-config-hero__name">{{ form.name || $t('file.config.unnamed') }}</div>
              <div class="file-config-hero__meta">
                <span class="file-config-hero__tag">{{ storageLabel }}</span>
                <span>{{ form.remark || $t('file.config.noRemark') }}</span>
              </div>
            </div>
          </div>
        </div>
      </template>

      <el-form ref="fileConfigFormRef" :model="form" :rules="rules" label-position="top" class="file-config-form">
        <section class="form-section">
          <h4>{{ $t('common.basicInfo') }}</h4>
          <el-row :gutter="18">
            <el-col :span="12">
              <el-form-item :label="$t('file.config.name')" prop="name">
                <el-input v-model="form.name" :placeholder="$t('common.pleaseInput', { label: $t('file.config.name') })" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item :label="$t('file.config.storage')" prop="storage">
                <el-select v-model="form.storage" :placeholder="$t('common.pleaseInput', { label: $t('file.config.storage') })" style="width: 100%" @change="handleStorageChange">
                  <el-option v-for="item in dicts" :key="item.dictValue" :label="item.dictLabel" :value="Number(item.dictValue)" />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item :label="$t('file.config.purpose')" prop="purpose">
                <el-radio-group v-model="form.purpose">
                  <el-radio v-for="item in purposeOptions" :key="item.value" :value="item.value">{{ item.label }}</el-radio>
                </el-radio-group>
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item :label="$t('common.remark')" prop="remark">
                <el-input v-model="form.remark" :placeholder="$t('common.pleaseInput', { label: $t('common.remark') })" />
              </el-form-item>
            </el-col>
          </el-row>
        </section>

        <section class="form-section">
          <h4>{{ $t('file.config.storageSection') }}</h4>
          <el-row :gutter="18">
            <template v-if="form.storage == 100">
              <el-col :span="12">
                <el-form-item :label="$t('file.config.basePath')" prop="config.basePath">
                  <el-input v-model="form.config.basePath" :placeholder="$t('common.pleaseInput', { label: $t('file.config.basePath') })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.domain')" prop="config.domain">
                  <el-input v-model="form.config.domain" :placeholder="$t('common.pleaseInput', { label: $t('file.config.domain') })" />
                </el-form-item>
              </el-col>
            </template>
            <template v-if="form.storage == 101">
              <el-col :span="24">
                <el-form-item :label="$t('file.config.domain')" prop="config.domain">
                  <el-input v-model="form.config.domain" :placeholder="$t('common.pleaseInput', { label: $t('file.config.domain') })" />
                </el-form-item>
              </el-col>
            </template>
            <template v-if="form.storage == 102 || form.storage == 103">
              <el-col :span="12">
                <el-form-item :label="$t('file.config.basePath')" prop="config.basePath">
                  <el-input
                    v-model="form.config.basePath"
                    :placeholder="form.storage == 102 ? $t('file.config.basePathFtpExample') : $t('common.pleaseInput', { label: $t('file.config.basePath') })"
                  />
                  <div v-if="form.storage == 102" class="form-tip">{{ $t('file.config.basePathFtpTip') }}</div>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.host')" prop="config.host">
                  <el-input v-model="form.config.host" :placeholder="$t('common.pleaseInput', { label: $t('file.config.host') })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.port')" prop="config.port">
                  <el-input-number v-model="form.config.port" :min="1" :max="65535" :placeholder="$t('common.pleaseInput', { label: $t('file.config.port') })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.username')" prop="config.username">
                  <el-input v-model="form.config.username" :placeholder="$t('common.pleaseInput', { label: $t('file.config.username') })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.password')" prop="config.password">
                  <el-input v-model="form.config.password" :placeholder="$t('common.pleaseInput', { label: $t('file.config.password') })" />
                </el-form-item>
              </el-col>
              <el-col v-if="form.storage == 102" :span="12">
                <el-form-item :label="$t('file.config.mode')" prop="config.mode">
                  <el-radio-group v-model="form.config.mode">
                    <el-radio value="Active">{{ $t('file.config.active') }}</el-radio>
                    <el-radio value="Passive">{{ $t('file.config.passive') }}</el-radio>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col v-if="form.storage == 102" :span="12">
                <el-form-item :label="$t('file.config.sslEnable')" prop="config.sslEnable">
                  <el-switch v-model="form.config.sslEnable" />
                  <div class="form-tip">{{ $t('file.config.sslEnableTip') }}</div>
                </el-form-item>
              </el-col>
              <el-col v-if="form.storage == 102" :span="12">
                <el-form-item :label="$t('file.config.charset')" prop="config.charset">
                  <el-select v-model="form.config.charset" style="width: 100%">
                    <el-option label="UTF-8" value="UTF-8" />
                    <el-option label="GBK" value="GBK" />
                    <el-option label="GB2312" value="GB2312" />
                  </el-select>
                  <div class="form-tip">{{ $t('file.config.charsetTip') }}</div>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.domain')" prop="config.domain">
                  <el-input v-model="form.config.domain" :placeholder="$t('common.pleaseInput', { label: $t('file.config.domain') })" />
                </el-form-item>
              </el-col>
            </template>
            <template v-if="form.storage == 104">
              <el-col :span="12">
                <el-form-item :label="$t('file.config.endpoint')" prop="config.endpoint">
                  <el-input
                    v-model="form.config.endpoint"
                    :placeholder="$t('common.pleaseInput', { label: $t('file.config.endpoint') })"
                    @input="handleEndpointInput"
                  />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.s3Port')">
                  <el-input-number
                    v-model="form.config.port"
                    :min="1"
                    :max="65535"
                    :controls="false"
                    :placeholder="$t('file.config.s3PortPlaceholder')"
                    style="width: 100%"
                  />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.bucket')" prop="config.bucket">
                  <el-input v-model="form.config.bucket" :placeholder="$t('common.pleaseInput', { label: $t('file.config.bucket') })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.isHttps')">
                  <el-switch v-model="form.config.isHttps" active-value="Y" inactive-value="N" />
                  <div class="form-tip">{{ $t('file.config.isHttpsTip') }}</div>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="accessKey" prop="config.accessKey">
                  <el-input v-model="form.config.accessKey" :placeholder="$t('common.pleaseInput', { label: 'accessKey' })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="accessSecret" prop="config.accessSecret">
                  <el-input v-model="form.config.accessSecret" :placeholder="$t('common.pleaseInput', { label: 'accessSecret' })" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.accessPolicy')" prop="config.accessPolicy">
                  <el-radio-group v-model="form.config.accessPolicy">
                    <el-radio value="0">private</el-radio>
                    <el-radio value="1">public</el-radio>
                    <el-radio value="2">custom</el-radio>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item :label="$t('file.config.domain')">
                  <el-input v-model="form.config.domain" :placeholder="$t('common.pleaseInput', { label: $t('file.config.domain') })" />
                </el-form-item>
              </el-col>
            </template>
          </el-row>
        </section>
      </el-form>
    </FormDrawer>
  </div>
</template>

<script setup name="FileConfig" lang="ts">
import { addFileConfig, delFileConfig, getFileConfig, listFileConfig, updateFileConfig, updateFileConfigPurpose, updateMasterConfig } from '@/api/basics/fileConfig';
import type { FileClientConfig, FileConfigForm, FileConfigPurpose, FileConfigQuery, FileConfigVO } from '@/api/basics/fileConfig/types';
import { getDicts } from '@/api/system/dict/data';
import type { DictDataVO } from '@/api/system/dict/data/types';
import animateConfig from '@/animate';
import modal from '@/plugins/modal';
import FormDrawer from '@/components/FormDrawer/index.vue';
import logoUrl from '@/assets/logo/logo.png';
import type { FormRules } from 'element-plus';
import { useI18n } from 'vue-i18n';

const { t } = useI18n();

const fileConfigList = ref<FileConfigVO[]>([]);
const buttonLoading = ref(false);
const loading = ref(true);
const showSearch = ref(true);
const ids = ref<Array<string | number>>([]);
const single = ref(true);
const multiple = ref(true);
const total = ref(0);

const queryFormRef = ref<ElFormInstance>();
const fileConfigFormRef = ref<ElFormInstance>();

const dicts = ref<DictDataVO[]>([]);

const dialog = reactive<DialogOption>({
  visible: false,
  title: ''
});

const purposeOptions = computed(() => [
  { value: 'GENERIC', label: t('file.config.purposeGeneric') },
  { value: 'VAULT_ASSET', label: t('file.config.purposeVaultAsset') }
]);

const purposeLabel = (purpose?: FileConfigPurpose) => purposeOptions.value.find((item) => item.value === purpose)?.label ?? '';

const initFormData: FileConfigForm = {
  id: undefined,
  name: undefined,
  purpose: 'GENERIC',
  storage: undefined,
  remark: undefined,
  config: {} as FileClientConfig
};
const data = reactive<PageData<FileConfigForm, FileConfigQuery>>({
  form: { ...initFormData },
  queryParams: {
    pageNum: 1,
    pageSize: 10,
    name: undefined,
    purpose: undefined,
    storage: undefined,
    createTime: undefined
  },
  rules: {}
});

const { queryParams, form } = toRefs(data);
const rules = computed<ElFormRules>(() => ({
  name: [{ required: true, message: t('file.config.nameRequired'), trigger: 'blur' }],
  storage: [{ required: true, message: t('file.config.storageRequired'), trigger: 'blur' }],
  remark: [{ required: true, message: t('file.config.remarkRequired'), trigger: 'blur' }],
  config: {
    basePath: [{ required: true, message: t('file.config.basePathRequired'), trigger: 'blur' }],
    host: [{ required: true, message: t('file.config.hostRequired'), trigger: 'blur' }],
    port: [{ required: true, message: t('file.config.portRequired'), trigger: 'blur' }],
    username: [{ required: true, message: t('file.config.usernameRequired'), trigger: 'blur' }],
    password: [{ required: true, message: t('file.config.passwordRequired'), trigger: 'blur' }],
    mode: [{ required: true, message: t('file.config.modeRequired'), trigger: 'change' }],
    endpoint: [{ required: true, message: t('file.config.endpointRequired'), trigger: 'blur' }],
    bucket: [{ required: true, message: t('file.config.bucketRequired'), trigger: 'blur' }],
    accessKey: [{ required: true, message: t('file.config.accessKeyRequired'), trigger: 'blur' }],
    accessSecret: [{ required: true, message: t('file.config.accessSecretRequired'), trigger: 'blur' }],
    domain: [{ required: true, message: t('file.config.domainRequired'), trigger: 'blur' }]
  } as FormRules
}));

const storageLabel = computed(() => {
  const dict = dicts.value.find((item: any) => Number(item.dictValue) === form.value.storage);
  return dict?.dictLabel || t('file.config.notSelected');
});

const hIndex = (index: number) => {
  return index + 1 + (queryParams.value.pageNum - 1) * queryParams.value.pageSize;
};

const storageFormatter = (row: any) => {
  const dict = dicts.value.find((item) => item.dictValue == row.storage);
  return dict?.dictLabel || '';
};

/** 查询文件配置列表 */
const getList = async () => {
  loading.value = true;
  const res = await listFileConfig(queryParams.value);
  fileConfigList.value = res.data?.rows ?? [];
  total.value = res.data?.total ?? 0;
  loading.value = false;
};

/** 取消按钮 */
const cancel = () => {
  reset();
  dialog.visible = false;
};

/** 表单重置 */
const reset = () => {
  form.value = { ...initFormData };
  fileConfigFormRef.value?.resetFields();
};

/** 搜索按钮操作 */
const handleQuery = () => {
  queryParams.value.pageNum = 1;
  getList();
};

/** 重置按钮操作 */
const resetQuery = () => {
  queryFormRef.value?.resetFields();
  handleQuery();
};

/** 多选框选中数据 */
const handleSelectionChange = (selection: FileConfigVO[]) => {
  ids.value = selection.map((item) => item.id);
  single.value = selection.length != 1;
  multiple.value = !selection.length;
};

/** 切换存储器时填充常见默认值，避免 FTP/SFTP 端口混用 */
const handleStorageChange = (storage: number) => {
  if (!form.value.config) {
    form.value.config = {} as FileClientConfig;
  }
  if (storage === 102) {
    form.value.config.port = form.value.config.port || 21;
    form.value.config.mode = form.value.config.mode || 'Passive';
    form.value.config.charset = form.value.config.charset || 'UTF-8';
    if (form.value.config.sslEnable === undefined) {
      form.value.config.sslEnable = true;
    }
  } else if (storage === 103) {
    form.value.config.port = form.value.config.port || 22;
    form.value.config.sslEnable = undefined;
    form.value.config.mode = undefined;
    form.value.config.charset = undefined;
  } else if (storage === 104) {
    form.value.config.isHttps = form.value.config.isHttps || 'N';
    form.value.config.accessPolicy = form.value.config.accessPolicy || '0';
  }
};

/** 输入带协议头的节点地址时自动联动 HTTPS 开关 */
const handleEndpointInput = (value: string) => {
  if (!form.value.config) {
    return;
  }
  const trimmed = (value || '').trim();
  if (/^https:\/\//i.test(trimmed)) {
    form.value.config.isHttps = 'Y';
  } else if (/^http:\/\//i.test(trimmed)) {
    form.value.config.isHttps = 'N';
  }
};

/** 新增按钮操作 */
const handleAdd = () => {
  reset();
  dialog.visible = true;
  dialog.title = t('file.config.addTitle');
};

/** 修改按钮操作 */
const handleUpdate = async (row?: FileConfigVO) => {
  reset();
  const configId = row?.id || ids.value[0];
  const res = await getFileConfig(configId);
  Object.assign(form.value, res.data);
  form.value.purpose = form.value.purpose || 'GENERIC';
  if (Number(form.value.storage) === 104 && form.value.config && !form.value.config.isHttps) {
    form.value.config.isHttps = /^https:\/\//i.test((form.value.config.endpoint || '').trim()) ? 'Y' : 'N';
  }
  dialog.visible = true;
  dialog.title = t('file.config.editTitle');
};

/** 提交按钮 */
const submitForm = () => {
  fileConfigFormRef.value?.validate(async (valid: boolean) => {
    if (valid) {
      buttonLoading.value = true;
      if (form.value.id) {
        await updateFileConfig(form.value).finally(() => (buttonLoading.value = false));
      } else {
        await addFileConfig(form.value).finally(() => (buttonLoading.value = false));
      }
      modal.msgSuccess(t('common.actionSuccess'));
      dialog.visible = false;
      await getList();
    }
  });
};

/** 删除按钮操作 */
const handleDelete = async (row?: FileConfigVO) => {
  const configIds = row?.id || ids.value;
  const configNames = row?.name || fileConfigList.value.filter((item) => ids.value.includes(item.id)).map((item) => item.name);
  const result = await modal
    .confirm(t('file.config.confirmDelete', { name: String(configNames) }))
    .catch((err) => err)
    .finally(() => (loading.value = false));

  if (result === 'confirm') {
    await delFileConfig(configIds);
    modal.msgSuccess(t('common.deleteSuccess'));
    await getList();
  }
};

/** 获取字典数据 */
const getDictData = async () => {
  const res = await getDicts('basics_file_storage');
  dicts.value = res.data ?? [];
};

/**
 * 卡片上的切换入口只在该行能承接的用途上出现：非主配置的 GENERIC 行可以接管 VAULT_ASSET，
 * 服务端会原子完成交接并把原持有者退回 GENERIC（设计 §7.5）。
 */
const purposeTargetFor = (row: FileConfigVO): FileConfigPurpose | undefined => {
  if (row.purpose !== 'GENERIC' || row.master) {
    return undefined;
  }
  return 'VAULT_ASSET';
};

/** 切换用途 */
const handleSwitchPurpose = async (row: FileConfigVO) => {
  const purpose = purposeTargetFor(row);
  if (!purpose) {
    return;
  }
  const result = await modal.confirm(t('file.config.confirmSwitchPurpose', { name: row.name, purpose: purposeLabel(purpose) })).catch((err) => err);
  if (result !== 'confirm') {
    return;
  }
  await updateFileConfigPurpose(row.id, purpose);
  modal.msgSuccess(t('file.config.switchPurposeSuccess'));
  await getList();
};

/** 设置主配置 */
const handleMaster = async (row: FileConfigVO) => {
  const masterId = row.id;
  const res = await updateMasterConfig(masterId);
  modal.msgSuccess(res.code === 200 ? t('file.config.setMasterSuccess') : t('file.config.cancelMasterSuccess'));
  await getList();
};

onMounted(() => {
  getList();
  getDictData();
});
</script>

<style lang="scss" scoped>
.file-config-hero {
  position: relative;
  overflow: hidden;
  padding: 24px 28px;
  color: #fff;
  background: linear-gradient(148deg, #0f3d33 0%, #1c5a48 70%, #256a55 100%);
}
.file-config-hero::after {
  content: '';
  position: absolute;
  top: -130px;
  right: -90px;
  width: 260px;
  height: 260px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.07);
}
.file-config-hero__top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 44px;
  font-size: 12px;
  font-weight: 700;
  color: #dff1e8;
  letter-spacing: 0.02em;
}
.file-config-hero__brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.file-config-hero__brand img {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}
.file-config-hero__divider {
  color: rgba(223, 241, 232, 0.5);
}
.file-config-hero__action {
  color: #c9e4d7;
}
.file-config-hero__profile {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 15px;
  margin-top: 22px;
}
.file-config-hero__icon {
  width: 58px;
  height: 58px;
  flex: none;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.16);
  font-size: 22px;
  font-weight: 700;
}
.file-config-hero__name {
  margin-bottom: 7px;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.file-config-hero__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #c9e4d7;
}
.file-config-hero__tag {
  padding: 4px 9px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  color: #eafff5;
  font-size: 11.5px;
  font-weight: 700;
}

.file-config-form :deep(.el-form-item) {
  margin-bottom: 16px;
}
.file-config-form :deep(.el-form-item__label) {
  padding-bottom: 6px;
  line-height: 1.3;
  font-size: 12.5px;
  font-weight: 600;
  color: #3f4a44;
}
.file-config-form :deep(.el-input__wrapper),
.file-config-form :deep(.el-select__wrapper),
.file-config-form :deep(.el-textarea__inner) {
  border-radius: 10px;
}
.file-config-form :deep(.el-form-item__content) {
  min-width: 0;
}
.form-section {
  padding: 0 0 15px;
  margin-bottom: 18px;
  border-bottom: 1px solid #edf0ef;
}
.form-section:last-child {
  padding-bottom: 0;
  margin-bottom: 0;
  border-bottom: 0;
}
.form-section h4 {
  margin: 0 0 13px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.06em;
  color: #6b7d74;
}
.form-tip {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.45;
  color: #7a8b83;
}
</style>

<style lang="scss" scoped>
/* 列表头部：标题 + 描述在左，操作按钮换行到下一行 */
.file-table-heading {
  margin-bottom: 10px;
}
.file-table-heading h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #15241e;
}
.file-table-heading p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: #5f7067;
  line-height: 1.5;
}
.file-table-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
