// Server-side reconciliation only. Never expose Drive identifiers or object keys to recipients.
import {validateMedia,privateMediaKey} from "./storage";
import {writeVerifiedObject,matchesObject,type PrivateBucket} from "./r2-binding";
type LegacyUpload={id:string;coach_id:string;action:string;status:string;storage_provider:string;transfer_mode:string;drive_file_id:string;folder_id:string;kind:string;file_name:string;mime_type:string;size_bytes:number;sha256:string;r2_object_key:null;storage_verified_at:null};
type SourceMetadata={id:string;parents:string[];mimeType:string;size:string;sha256Checksum:string;trashed:boolean};
const idPattern=/^[A-Za-z0-9_-]{10,200}$/;
export async function verifyLegacyMediaForMigration(bucket:PrivateBucket,ownerId:string,row:LegacyUpload,source:SourceMetadata,request:Request){
 // ownerId MUST come from the existing authenticated owner boundary, never request JSON.
 if(row.coach_id!==ownerId||row.action!=="upload"||row.status!=="completed"||row.storage_provider!=="legacy"||!["legacy_queue","direct_make"].includes(row.transfer_mode)||row.r2_object_key!==null||row.storage_verified_at!==null||!idPattern.test(row.drive_file_id)||!idPattern.test(row.folder_id))throw Error("Legacy receipt not eligible");
 const m=validateMedia(row);
 if(source.id!==row.drive_file_id||source.trashed!==false||!Array.isArray(source.parents)||!source.parents.includes(row.folder_id)||source.mimeType!==m.mime_type||source.size!==String(m.size_bytes)||source.sha256Checksum!==m.sha256)throw Error("Source metadata mismatch");
 const expected=privateMediaKey(ownerId,row.id,m.sha256);
 const key=await writeVerifiedObject(bucket,ownerId,row.id,m,request);
 if(key!==expected||!matchesObject(await bucket.head(expected),m))throw Error("Physical verification failed");
 // Caller must commit the archival mapping and canonical receipt in one guarded DB transaction.
 // A failed commit never removes the original Drive file; identical R2 bytes can be reused.
 return {id:row.id,coachId:ownerId,sourceDriveId:row.drive_file_id,sourceFolderId:row.folder_id,sourceTransferMode:row.transfer_mode,sha256:m.sha256,sizeBytes:m.size_bytes,mimeType:m.mime_type,key};
}
